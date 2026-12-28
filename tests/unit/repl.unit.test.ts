import { beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import type * as Harness from '@mikode13/harness';
import type { Agent, ProgressEvent } from '@mikode13/harness';
import { createAgent, createOrchestrator } from '@mikode13/harness';
import { PromptEmitter } from '../../src/adapters/promptEmitter.js';
import { ConversationLoop, type Answering } from '../../src/conversationLoop.js';
import { CliUsageError } from '../../src/errors.js';
import { Repl } from '../../src/repl.js';

const loop = vi.hoisted(() => ({
	start: vi.fn(() => Promise.resolve<'closed' | 'failed'>('closed')),
	cancel: vi.fn(),
	close: vi.fn(),
}));

const terminal = vi.hoisted(() => ({
	interactive: true,
	emit: vi.fn<(prompt: string, signal: AbortSignal) => Promise<string>>(),
	dropTyped: vi.fn(),
	close: vi.fn(),
	onInterrupt: vi.fn<(listener: () => void) => () => void>(),
}));

// The factories would build provider clients, readline would take over the test runner's stdin,
// and the loop has its own tests, so these tests check only how the session wires them together.
vi.mock('@mikode13/harness', async importOriginal => ({
	...(await importOriginal<typeof Harness>()),
	createAgent: vi.fn(),
	createOrchestrator: vi.fn(),
}));
vi.mock('../../src/adapters/promptEmitter.js', () => ({
	PromptEmitter: vi.fn(function () {
		return terminal;
	}),
}));
vi.mock('../../src/conversationLoop.js', () => ({
	ConversationLoop: vi.fn(function () {
		return loop;
	}),
}));
vi.mock('../../src/spinner.js', () => ({
	Spinner: vi.fn(function () {
		return { startSpinner: vi.fn(), stopSpinner: vi.fn() };
	}),
}));

const agent: Agent = { run: vi.fn() };
const orchestrator: Agent = { run: vi.fn() };

let stdout: MockInstance<typeof process.stdout.write>;

function stdoutText(): string {
	return stdout.mock.calls.map(call => String(call[0])).join('');
}

function pressCtrlC(): void {
	const onCancel = terminal.onInterrupt.mock.calls[0]?.[0];
	if (!onCancel) throw new Error('The session did not register a Ctrl+C listener');
	onCancel();
}

function report(event: ProgressEvent): void {
	const callback = vi.mocked(ConversationLoop).mock.calls[0]?.[1];
	if (!callback) throw new Error('The session did not create its conversation loop');
	callback(event);
}

function pressCtrlCAt(now: number): void {
	vi.spyOn(Date, 'now').mockReturnValue(now);
	pressCtrlC();
}

beforeEach(() => {
	vi.clearAllMocks();
	vi.restoreAllMocks();
	vi.mocked(createAgent).mockReturnValue(agent);
	vi.mocked(createOrchestrator).mockReturnValue(orchestrator);
	stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
});

describe('interactive session agent', () => {
	it('runs the orchestrator when no agent is given', () => {
		new Repl([]);

		expect(createOrchestrator).toHaveBeenCalledWith({ autoApprove: false });
		expect(createAgent).not.toHaveBeenCalled();
		expect(vi.mocked(ConversationLoop).mock.calls[0]?.[0]).toBe(orchestrator);
	});

	it('passes --auto-approve to the orchestrator', () => {
		new Repl(['--auto-approve']);

		expect(createOrchestrator).toHaveBeenCalledWith({ autoApprove: true });
	});

	it('talks to the selected agent directly when --agent is given', () => {
		new Repl([
			'--agent',
			'anthropic',
			'--model',
			'sonnet',
			'--reasoning-effort',
			'low',
			'--auto-approve',
		]);

		expect(createAgent).toHaveBeenCalledWith('anthropic', {
			model: 'sonnet',
			reasoningEffort: 'low',
			autoApprove: true,
		});
		expect(createOrchestrator).not.toHaveBeenCalled();
		expect(vi.mocked(ConversationLoop).mock.calls[0]?.[0]).toBe(agent);
	});

	it.each([
		['a model without an agent', ['--model', 'sonnet']],
		['a reasoning effort without an agent', ['--reasoning-effort', 'low']],
		['an unknown agent', ['--agent', 'gemini']],
		['a prompt, which only single-turn takes', ['review this diff']],
		['a prompt file, which only single-turn takes', ['--prompt-file', 'prompt.txt']],
		[
			'a folder to read, which only single-turn takes',
			['--agent', 'anthropic', '--read-only', '.'],
		],
	])('rejects %s before readline takes over stdin', (_case, args) => {
		expect(() => new Repl(args)).toThrow(CliUsageError);
		// An open readline interface would keep the process alive instead of exiting with 2.
		expect(PromptEmitter).not.toHaveBeenCalled();
	});
});

describe('interactive session Ctrl+C', () => {
	it('cancels the running turn', () => {
		new Repl([]);
		report({ type: 'turnStarted' });

		pressCtrlC();

		expect(loop.cancel).toHaveBeenCalledOnce();
		expect(stdout).not.toHaveBeenCalled();
	});

	it('asks for confirmation instead of exiting on the first press while idle', () => {
		new Repl([]);

		pressCtrlCAt(0);

		expect(loop.cancel).not.toHaveBeenCalled();
		expect(stdoutText()).toBe('Press Ctrl+C again to exit.\n');
	});

	it('exits on a second press within three seconds', () => {
		new Repl([]);

		pressCtrlCAt(0);
		pressCtrlCAt(2999);

		expect(loop.cancel).toHaveBeenCalledOnce();
	});

	it('asks again when the second press comes after three seconds', () => {
		new Repl([]);

		pressCtrlCAt(0);
		pressCtrlCAt(3000);

		expect(loop.cancel).not.toHaveBeenCalled();
		expect(stdout).toHaveBeenCalledTimes(2);
	});

	it('treats a press as idle again once the turn ends', () => {
		new Repl([]);
		report({ type: 'turnStarted' });
		report({ type: 'turnEnded' });

		pressCtrlCAt(0);

		expect(loop.cancel).not.toHaveBeenCalled();
		expect(stdoutText()).toBe('Press Ctrl+C again to exit.\n');
	});
});

describe('interactive session approvals and questions', () => {
	const signal = new AbortController().signal;
	const deletion = { tool: 'delete', input: { path: 'a.txt' }, risk: 'destructive' } as const;

	function answering(): Answering {
		const given = vi.mocked(ConversationLoop).mock.calls[0]?.[4];
		if (!given) throw new Error('The session gave its runs nobody to answer');
		return given;
	}

	it('asks the terminal to approve, and remembers "always" for the whole session', async () => {
		new Repl([]);
		terminal.emit.mockResolvedValueOnce('a');

		await expect(answering().approve?.(deletion, signal)).resolves.toMatchObject({
			approved: true,
		});
		await expect(answering().approve?.(deletion, signal)).resolves.toMatchObject({
			approved: true,
		});

		expect(terminal.emit).toHaveBeenCalledOnce();
	});

	it('drops what was already typed before printing the call to approve', async () => {
		new Repl([]);
		terminal.emit.mockResolvedValueOnce('y');

		await answering().approve?.(deletion, signal);

		expect(terminal.dropTyped.mock.invocationCallOrder[0]).toBeLessThan(
			stdout.mock.invocationCallOrder[0] ?? 0,
		);
	});

	it('asks the terminal what the agent asks', async () => {
		new Repl([]);
		terminal.emit.mockResolvedValueOnce('1');
		const options = [{ label: 'npm', description: 'The default.' }];

		await expect(
			answering().ask?.([{ question: 'Which one?', options, multiSelect: false }], signal),
		).resolves.toEqual(['npm']);
	});

	it('holds what other agents narrate until the question is answered', async () => {
		new Repl([]);
		report({ type: 'turnStarted' });
		let answer!: (line: string) => void;
		terminal.emit.mockReturnValueOnce(
			new Promise(resolve => {
				answer = resolve;
			}),
		);
		const approval = answering().approve?.(deletion, signal);
		await vi.waitFor(() => {
			expect(terminal.emit).toHaveBeenCalledOnce();
		});

		report({ type: 'reasoning', message: 'still reading' });
		expect(stdoutText()).not.toContain('still reading');

		answer('y');
		await approval;
		expect(stdoutText()).toContain('still reading');
	});
});

describe('interactive session lifecycle', () => {
	it('prints progress events', () => {
		new Repl([]);
		report({ type: 'turnStarted' });

		report({ type: 'reasoning', message: 'inspecting the diff' });

		expect(stdoutText()).toContain('inspecting the diff');
	});

	it('exits with 0 when the user leaves, and with 1 when a failure ended the session', async () => {
		await expect(new Repl([]).start()).resolves.toBe(0);

		loop.start.mockResolvedValueOnce('failed');
		await expect(new Repl([]).start()).resolves.toBe(1);
	});

	it('closes the loop once it ends', async () => {
		await new Repl([]).start();

		expect(loop.start).toHaveBeenCalledOnce();
		expect(loop.close).toHaveBeenCalledAfter(loop.start);
	});

	it('closes the loop when it fails, so the terminal does not keep the process alive', async () => {
		const failure = new Error('the terminal failed');
		loop.start.mockRejectedValueOnce(failure);

		await expect(new Repl([]).start()).rejects.toBe(failure);

		expect(loop.close).toHaveBeenCalledOnce();
	});
});
