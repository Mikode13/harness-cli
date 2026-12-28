import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dispatch } from '../../src/dispatch.js';
import { claudeSdk } from '../support/fakes/claudeAgentSdk.fake.js';
import { codexSdk } from '../support/fakes/codexSdk.fake.js';
import { captureOutput, type CapturedOutput } from '../support/fixtures/output.fixture.js';

// The end of the input and Ctrl+C are readline's own behavior, so unlike the rest of the interactive tests
// these run the real one, on a stream in place of the process's stdin.

const stdin = Object.getOwnPropertyDescriptor(process, 'stdin');
const stdoutIsTTY = Object.getOwnPropertyDescriptor(process.stdout, 'isTTY');
let input: PassThrough;
let output: CapturedOutput;

beforeEach(() => {
	vi.restoreAllMocks();
	claudeSdk.reset();
	codexSdk.reset();
	input = new PassThrough();
	Object.defineProperty(process, 'stdin', { configurable: true, value: input });
	output = captureOutput();
});

afterEach(() => {
	if (stdin) Object.defineProperty(process, 'stdin', stdin);
});

describe('interactive session whose input ends', () => {
	it('closes when it ends at an idle prompt', async () => {
		const session = dispatch(['--agent', 'anthropic']);

		input.end();

		await expect(session).resolves.toBe(0);
		expect(claudeSdk.calls).toHaveLength(0);
		expect(output.stdout()).toContain('thanks, bye!');
		expect(output.stderr()).toBe('');
	});

	it('finishes the turn it ended in, then closes without asking again', async () => {
		claudeSdk.respond('Retries are capped.');

		const session = dispatch(['--agent', 'anthropic']);
		input.end('explain the retry policy\n');

		await expect(session).resolves.toBe(0);
		expect(claudeSdk.calls.map(call => call.prompt)).toEqual(['explain the retry policy']);
		expect(output.stdout()).toContain('Retries are capped.');
		expect(output.stdout()).toContain('thanks, bye!');
		expect(output.stderr()).toBe('');
	});

	it('answers each prompt with the next piped line, and skips a blank one', async () => {
		claudeSdk.respond('First.');
		claudeSdk.respond('Second.');

		const session = dispatch(['--agent', 'anthropic']);
		input.end('one\n\ntwo\n');

		await expect(session).resolves.toBe(0);
		expect(claudeSdk.calls.map(call => call.prompt)).toEqual(['one', 'two']);
	});

	it('starts no turn for the lines left when nobody reads its output anymore', async () => {
		codexSdk.runUntilAborted();
		codexSdk.respond('Nobody reads this.');
		const session = dispatch(['--agent', 'openai']);
		input.end('one\ntwo\nthree\n');
		await vi.waitFor(() => {
			expect(codexSdk.prompts).toEqual(['one']);
		});

		process.stdout.emit('error', Object.assign(new Error('write EPIPE'), { code: 'EPIPE' }));

		await expect(session).resolves.toBe(0);
		expect(codexSdk.prompts).toEqual(['one']);
	});

	it('exits with 1 when a failure ends it, and leaves the prompts after it', async () => {
		codexSdk.failTurn('the model is gone');

		const session = dispatch(['--agent', 'openai']);
		input.end('one\ntwo\n');

		await expect(session).resolves.toBe(1);
		expect(codexSdk.prompts).toEqual(['one']);
		expect(output.stderr()).toContain('Turn failed from codex sdk');
	});
});

describe('interactive session typed at a terminal with its output redirected', () => {
	beforeEach(() => {
		Object.assign(input, { isTTY: true });
		// The runner's own output may be a terminal, where readline reads the keys itself.
		Object.defineProperty(process.stdout, 'isTTY', { configurable: true, value: false });
	});

	afterEach(() => {
		if (stdoutIsTTY) Object.defineProperty(process.stdout, 'isTTY', stdoutIsTTY);
		else Reflect.deleteProperty(process.stdout, 'isTTY');
	});

	it('cancels only the turn on Ctrl+C, and closes on two more at the idle prompt', async () => {
		codexSdk.runUntilAborted();
		const session = dispatch(['--agent', 'openai']);
		input.write('one\n');
		await vi.waitFor(() => {
			expect(codexSdk.prompts).toEqual(['one']);
		});

		process.emit('SIGINT');
		codexSdk.respond('Second.');
		await vi.waitFor(() => {
			expect(output.stdout().match(/> /gu)).toHaveLength(2);
		});
		input.write('two\n');
		await vi.waitFor(() => {
			expect(output.stdout().match(/> /gu)).toHaveLength(3);
		});
		expect(output.stdout()).toContain('Second.');

		process.emit('SIGINT');
		expect(output.stdout()).toContain('Press Ctrl+C again to exit.');
		process.emit('SIGINT');

		await expect(session).resolves.toBe(0);
		expect(output.stderr()).toBe('');
	});

	it('closes when nobody reads its output anymore, as when Ctrl+C ended the tee', async () => {
		codexSdk.runUntilAborted();
		const session = dispatch(['--agent', 'openai']);
		input.write('one\n');
		await vi.waitFor(() => {
			expect(codexSdk.prompts).toEqual(['one']);
		});

		process.stdout.emit('error', Object.assign(new Error('write EPIPE'), { code: 'EPIPE' }));

		await expect(session).resolves.toBe(0);
		expect(output.stderr()).toBe('');
	});
});
