import { describe, expect, it, vi } from 'vitest';
import type { Agent, AgentResponse, ProgressEvent } from '@mikode13/harness';
import { RecoverableError, UnrecoverableError } from '@mikode13/harness';
import { ConversationLoop } from '../../src/conversationLoop.js';

type EmitResult = string | { error: unknown };

function createPromptEmitter(...replies: EmitResult[]) {
	return {
		emit: vi.fn(() => {
			const reply = replies.shift();
			if (typeof reply === 'string') return Promise.resolve(reply);
			return Promise.reject(
				reply?.error instanceof Error ? reply.error : new Error(String(reply?.error)),
			);
		}),
		close: vi.fn(),
	};
}

function createOutput() {
	return { print: vi.fn(), printStyled: vi.fn(), printError: vi.fn() };
}

function response(overrides: Partial<AgentResponse> = {}): AgentResponse {
	return {
		response: 'answer',
		tokens: { inputTokens: 3, readCacheTokens: 7, writtenCacheTokens: 2, outputTokens: 5 },
		duration: 2,
		...overrides,
	};
}

function abortError(): DOMException {
	return new DOMException('The operation was aborted', 'AbortError');
}

describe('ConversationLoop', () => {
	it('forwards progress and prints usage for a successful response', async () => {
		const promptEmitter = createPromptEmitter('hello', { error: abortError() });
		const output = createOutput();
		const progress: ProgressEvent = { type: 'reasoning', message: 'thinking' };
		const callback = vi.fn();
		const agent: Agent = {
			run: vi.fn((...[, options]: Parameters<Agent['run']>) => {
				options.onProgress?.(progress);
				return Promise.resolve(response());
			}),
		};
		const loop = new ConversationLoop(agent, callback, promptEmitter, output);

		await loop.start();

		expect(callback).toHaveBeenCalledWith(progress);
		expect(output.print).toHaveBeenCalledWith('usage:');
		expect(output.print).toHaveBeenCalledWith('duration: 2s');
		expect(output.print).toHaveBeenCalledWith('inputTokens: 3');
		expect(output.print).toHaveBeenCalledWith('readCacheTokens: 7');
		expect(output.print).toHaveBeenCalledWith('writtenCacheTokens: 2');
		expect(output.print).toHaveBeenCalledWith('outputTokens: 5');
	});

	it('emits turnStarted before running the agent and turnEnded after it settles', async () => {
		const promptEmitter = createPromptEmitter('hello', { error: abortError() });
		const callback = vi.fn();
		const agent: Agent = { run: vi.fn().mockResolvedValue(response()) };
		const loop = new ConversationLoop(agent, callback, promptEmitter, createOutput());

		await loop.start();

		const eventTypes = callback.mock.calls.map(call => (call[0] as ProgressEvent).type);
		expect(eventTypes).toEqual(['turnStarted', 'turnEnded']);
	});

	it('ends the turn before printing its usage, so the spinner is off that line', async () => {
		const promptEmitter = createPromptEmitter('hello', { error: abortError() });
		const output = createOutput();
		const callback = vi.fn();
		const agent: Agent = { run: vi.fn().mockResolvedValue(response()) };

		await new ConversationLoop(agent, callback, promptEmitter, output).start();

		expect(callback).toHaveBeenLastCalledWith({ type: 'turnEnded' });
		expect(callback.mock.invocationCallOrder.at(-1)).toBeLessThan(
			output.print.mock.invocationCallOrder[0] ?? 0,
		);
	});

	it('starts no turn for a blank line', async () => {
		const promptEmitter = createPromptEmitter('', '  ', { error: abortError() });
		const run = vi.fn();

		await new ConversationLoop({ run }, vi.fn(), promptEmitter, createOutput()).start();

		expect(run).not.toHaveBeenCalled();
		expect(promptEmitter.emit).toHaveBeenCalledTimes(3);
	});

	it('still emits turnEnded when the agent run fails', async () => {
		const promptEmitter = createPromptEmitter('hello', { error: abortError() });
		const callback = vi.fn();
		const agent: Agent = { run: vi.fn().mockRejectedValue(new Error('boom')) };
		const loop = new ConversationLoop(agent, callback, promptEmitter, createOutput());

		await loop.start();

		const eventTypes = callback.mock.calls.map(call => (call[0] as ProgressEvent).type);
		expect(eventTypes).toEqual(['turnStarted', 'turnEnded']);
	});

	it('says the usage is unknown when the provider did not report it', async () => {
		const promptEmitter = createPromptEmitter('hello', { error: abortError() });
		const output = createOutput();
		const agent: Agent = { run: vi.fn().mockResolvedValue({ response: 'answer', duration: 2 }) };
		const loop = new ConversationLoop(agent, vi.fn(), promptEmitter, output);

		await loop.start();

		expect(output.print).toHaveBeenCalledWith('tokens: unknown, a call did not report its usage');
		expect(output.print).not.toHaveBeenCalledWith(expect.stringContaining('inputTokens'));
	});

	it('prints what a failed run spent before failing', async () => {
		const promptEmitter = createPromptEmitter('hello', { error: abortError() });
		const output = createOutput();
		const failure = new RecoverableError('overloaded', {
			cause: 'busy',
			tokens: { inputTokens: 11, readCacheTokens: 0, writtenCacheTokens: 0, outputTokens: 1 },
		});
		const agent: Agent = { run: vi.fn().mockRejectedValue(failure) };
		const loop = new ConversationLoop(agent, vi.fn(), promptEmitter, output);

		await loop.start();

		expect(output.print).toHaveBeenCalledWith('usage before the failure:');
		expect(output.print).toHaveBeenCalledWith('inputTokens: 11');
		expect(output.printError).toHaveBeenCalledWith(failure);
	});

	it('gives every run who answers its approvals and questions', async () => {
		const promptEmitter = createPromptEmitter('hello', { error: abortError() });
		const run = vi.fn().mockResolvedValue(response());
		const answering = { approve: vi.fn(), ask: vi.fn() };
		const loop = new ConversationLoop({ run }, vi.fn(), promptEmitter, createOutput(), answering);

		await loop.start();

		expect(run).toHaveBeenCalledWith('hello', expect.objectContaining(answering));
	});

	it('takes a run that timed out as cancelled, and asks for the next prompt', async () => {
		const promptEmitter = createPromptEmitter('hello', { error: abortError() });
		const output = createOutput();
		const run = vi.fn().mockRejectedValue(new DOMException('Timed out', 'TimeoutError'));
		const loop = new ConversationLoop({ run }, vi.fn(), promptEmitter, output);

		await loop.start();

		expect(output.printError).not.toHaveBeenCalled();
		expect(promptEmitter.emit).toHaveBeenCalledTimes(2);
	});

	it('exits immediately on an interrupt while idle at the prompt', async () => {
		const promptEmitter = createPromptEmitter({ error: abortError() });
		const run = vi.fn();
		const loop = new ConversationLoop({ run }, vi.fn(), promptEmitter, createOutput());

		await expect(loop.start()).resolves.toBe('closed');

		expect(promptEmitter.emit).toHaveBeenCalledOnce();
		expect(run).not.toHaveBeenCalled();
	});

	it('cancels only the current turn on an interrupt while the agent is running, then asks for the next prompt', async () => {
		const promptEmitter = createPromptEmitter('hello', 'world', { error: abortError() });
		const run = vi.fn().mockRejectedValueOnce(abortError()).mockResolvedValueOnce(response());
		const loop = new ConversationLoop({ run }, vi.fn(), promptEmitter, createOutput());

		await loop.start();

		expect(run).toHaveBeenCalledTimes(2);
		expect(promptEmitter.emit).toHaveBeenCalledTimes(3);
	});

	it('reports an unrecoverable agent failure and stops asking for prompts', async () => {
		const promptEmitter = createPromptEmitter('hello');
		const output = createOutput();
		const failure = new UnrecoverableError('cannot continue', { cause: 'fatal' });
		const agent: Agent = { run: vi.fn().mockRejectedValue(failure) };
		const loop = new ConversationLoop(agent, vi.fn(), promptEmitter, output);

		await expect(loop.start()).resolves.toBe('failed');

		expect(output.printError).toHaveBeenCalledWith(failure);
		expect(promptEmitter.emit).toHaveBeenCalledOnce();
	});

	it('reports an unexpected prompt failure and asks again', async () => {
		const promptEmitter = createPromptEmitter(
			{ error: new Error('unexpected') },
			{ error: abortError() },
		);
		const output = createOutput();
		const run = vi.fn();
		const loop = new ConversationLoop({ run }, vi.fn(), promptEmitter, output);

		await loop.start();

		expect(output.printError).toHaveBeenCalledWith(new Error('unexpected'));
		expect(run).not.toHaveBeenCalled();
	});

	it('reports unexpected agent failures before continuing', async () => {
		const promptEmitter = createPromptEmitter('hello', { error: abortError() });
		const output = createOutput();
		const failure = new Error('unexpected');
		const agent: Agent = { run: vi.fn().mockRejectedValue(failure) };
		const loop = new ConversationLoop(agent, vi.fn(), promptEmitter, output);

		await loop.start();

		expect(output.printError).toHaveBeenCalledWith(failure);
	});

	it('cancel() aborts the signal passed to the active operation', async () => {
		let capturedSignal: AbortSignal | undefined;
		const promptEmitter = {
			emit: vi.fn((_prompt: string, signal: AbortSignal) => {
				capturedSignal = signal;
				return new Promise<string>(() => undefined);
			}),
			close: vi.fn(),
		};
		const loop = new ConversationLoop({ run: vi.fn() }, vi.fn(), promptEmitter, createOutput());

		void loop.start();
		await Promise.resolve();

		loop.cancel();

		expect(capturedSignal?.aborted).toBe(true);
	});

	it('closes the prompt emitter and says goodbye', () => {
		const promptEmitter = createPromptEmitter();
		const output = createOutput();
		const loop = new ConversationLoop({ run: vi.fn() }, vi.fn(), promptEmitter, output);

		loop.close();

		expect(promptEmitter.close).toHaveBeenCalledOnce();
		expect(output.print).toHaveBeenCalledWith('thanks, bye!');
	});
});
