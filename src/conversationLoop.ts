import type { Agent, Approver, Asker, Callback, Tokens } from '@mikode13/harness';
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

	async start(): Promise<void> {
		// eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- deliberate infinite loop, exited via `break` on an idle interrupt or an unrecoverable error
		while (true) {
			let prompt: string;
			try {
				this.abortController = new AbortController();
				prompt = await this.promptEmitter.emit('> ', this.abortController.signal);
			} catch (error) {
				if (isAbortError(error)) break;
				this.output.printError(error);
				continue;
			}

			this.callback({ type: 'turnStarted' });
			try {
				this.abortController = new AbortController();
				const { duration, tokens } = await this.agent.run(prompt, {
					...this.answering,
					signal: this.abortController.signal,
					onProgress: this.callback,
				});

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

				if (error instanceof UnrecoverableError) {
					this.output.printError(error);
					break;
				}

				this.output.printError(error);
			} finally {
				this.callback({ type: 'turnEnded' });
			}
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
