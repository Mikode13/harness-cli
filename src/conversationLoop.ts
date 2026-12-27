import type { Agent, AgentResponse, Approver, Asker, Callback, Tokens } from '@mikode13/harness';
import { RecoverableError, UnrecoverableError, isAbortError } from '@mikode13/harness';
import type { IPromptEmitter } from './promptEmitter.ts';
import type { IOutput } from './output.ts';

/** Who answers what an agent asks during a turn. */
export interface Answering {
	approve?: Approver;
	ask?: Asker;
}

export class ConversationLoop {
	private readonly promptEmitter: IPromptEmitter;
	private readonly output: IOutput;
	private readonly agent: Agent;
	private readonly callback: Callback;
	private readonly answering: Answering;
	private abortController?: AbortController;

	constructor(
		agent: Agent,
		callback: Callback,
		promptEmitter: IPromptEmitter,
		output: IOutput,
		answering: Answering = {},
	) {
		this.agent = agent;
		this.callback = callback;
		this.promptEmitter = promptEmitter;
		this.output = output;
		this.answering = answering;
	}

	/** Asks for prompts until the user leaves, or a failure no later turn can recover from. */
	async start(): Promise<'closed' | 'failed'> {
		// eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- deliberate infinite loop, exited on an idle interrupt or an unrecoverable error
		while (true) {
			let prompt: string;
			try {
				this.abortController = new AbortController();
				prompt = await this.promptEmitter.emit('> ', this.abortController.signal);
			} catch (error) {
				if (isAbortError(error)) return 'closed';
				this.output.printError(error);
				continue;
			}

			if (prompt.trim() === '') continue;

			try {
				const { duration, tokens } = await this.runTurn(prompt);

				this.output.print('usage:');
				this.output.print(`duration: ${String(duration)}s`);
				this.printTokens(tokens);
			} catch (error) {
				if (isAbortError(error)) continue;

				// A failed run was billed for whatever it spent before failing.
				if (
					(error instanceof RecoverableError || error instanceof UnrecoverableError) &&
					(error.tokens || error.usageUnreported)
				) {
					this.output.print('usage before the failure:');
					this.printTokens(error.tokens);
				}

				this.output.printError(error);
				if (error instanceof UnrecoverableError) return 'failed';
			}
		}
	}

	/** Ends the turn before its outcome is printed, so the spinner is off the line it goes on. */
	private async runTurn(prompt: string): Promise<AgentResponse> {
		this.callback({ type: 'turnStarted' });
		try {
			this.abortController = new AbortController();
			return await this.agent.run(prompt, {
				...this.answering,
				signal: this.abortController.signal,
				onProgress: this.callback,
			});
		} finally {
			this.callback({ type: 'turnEnded' });
		}
	}

	private printTokens(tokens: Tokens | undefined): void {
		if (!tokens) {
			this.output.print('tokens: unknown, a call did not report its usage');
			return;
		}

		this.output.print(`inputTokens: ${String(tokens.inputTokens)}`);
		this.output.print(`readCacheTokens: ${String(tokens.readCacheTokens)}`);
		this.output.print(`writtenCacheTokens: ${String(tokens.writtenCacheTokens)}`);
		this.output.print(`outputTokens: ${String(tokens.outputTokens)}`);
	}

	cancel(): void {
		this.abortController?.abort();
	}

	close(): void {
		this.promptEmitter.close();
		this.output.print('thanks, bye!');
	}
}
