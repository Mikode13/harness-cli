import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dispatch } from '../../src/dispatch.js';
import { claudeSdk } from '../support/fakes/claudeAgentSdk.fake.js';
import { captureOutput, type CapturedOutput } from '../support/fixtures/output.fixture.js';

// The end of the input is readline's own behavior, so unlike the rest of the interactive tests
// these run the real one, on a stream in place of the process's stdin.

const stdin = Object.getOwnPropertyDescriptor(process, 'stdin');
let input: PassThrough;
let output: CapturedOutput;

beforeEach(() => {
	vi.restoreAllMocks();
	claudeSdk.reset();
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

	it('answers each prompt with the next piped line', async () => {
		claudeSdk.respond('First.');
		claudeSdk.respond('Second.');

		const session = dispatch(['--agent', 'anthropic']);
		input.end('one\ntwo\n');

		await expect(session).resolves.toBe(0);
		expect(claudeSdk.calls.map(call => call.prompt)).toEqual(['one', 'two']);
	});
});
