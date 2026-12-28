import { createAgent, createOrchestrator, rememberApprovals } from '@mikode13/harness';
import type { Agent, ProgressEvent, UserQuestion } from '@mikode13/harness';
import { Output } from './adapters/output.ts';
import { PromptEmitter } from './adapters/promptEmitter.ts';
import { ConversationLoop } from './conversationLoop.ts';
import type { IOutput } from './output.ts';
import { Spinner } from './spinner.ts';
import { ProgressEventFormatter } from './progressEventFormatter.ts';
import { parseHarnessArgs } from './agentOptions.ts';
import { CliUsageError } from './errors.ts';
import { createPromptQueue } from './promptQueue.ts';
import { approvalKey, createTerminalApprover } from './terminalApprover.ts';
import { createTerminalAsker } from './terminalAsker.ts';

const exitConfirmationWindowMs = 3000;

/** `--agent` talks to one agent directly; without it the session runs the orchestrator. */
function buildAgent(args: readonly string[]): Agent {
	const { provider, model, reasoningEffort, autoApprove, promptFile, readOnly } = parseHarnessArgs(
		args,
		{ allowPositionals: false },
	).options;

	if (promptFile !== undefined) {
		throw new CliUsageError('--prompt-file is only available with single-turn');
	}

	if (readOnly !== undefined) {
		throw new CliUsageError('--read-only is only available with single-turn');
	}

	if (!provider) {
		// The orchestrator picks its own models, so ignoring these would misreport what runs.
		if (model !== undefined || reasoningEffort !== undefined) {
			throw new CliUsageError('--model and --reasoning-effort require --agent');
		}
		return createOrchestrator({ autoApprove });
	}

	return createAgent(provider, { model, reasoningEffort, autoApprove });
}

export class Repl {
	private readonly loop: ConversationLoop;
	private readonly promptEmitter: PromptEmitter;
	private readonly output: IOutput = new Output();
	private readonly spinner = new Spinner();
	private readonly progress = new ProgressEventFormatter();
	private asking = false;
	/** What agents narrated while the user was answering, printed once they have. */
	private readonly held: string[] = [];
	private turnActive = false;
	private cancelRequestedAt: number | undefined;

	constructor(args: readonly string[]) {
		// A rejected command line must throw before readline takes over stdin and keeps the
		// process alive.
		const agent = buildAgent(args);
		const promptEmitter = new PromptEmitter();
		this.promptEmitter = promptEmitter;
		promptEmitter.onInterrupt(this.onCancel);

		// Agents working at once take turns at the one terminal. The memory outside of the turn
		// lets an approval that waited find an "always" given meanwhile.
		const queued = createPromptQueue();
		const askInTerminal = createTerminalAsker(promptEmitter, this.output);
		const approveInTerminal = createTerminalApprover(promptEmitter, this.output);
		this.loop = new ConversationLoop(agent, this.callback, promptEmitter, this.output, {
			ask: queued((questions: UserQuestion[], signal: AbortSignal) =>
				this.whileAsking(promptEmitter, () => askInTerminal(questions, signal)),
			),
			approve: queued(
				rememberApprovals(
					(request, signal) =>
						this.whileAsking(promptEmitter, () => approveInTerminal(request, signal)),
					{ key: approvalKey },
				),
			),
		});
	}

	/**
	 * Keeps the spinner, the narration of agents still working and what was already typed off the
	 * user's question.
	 */
	private async whileAsking<Answer>(
		promptEmitter: PromptEmitter,
		answer: () => Promise<Answer>,
	): Promise<Answer> {
		this.spinner.stopSpinner();
		promptEmitter.dropTyped();
		this.asking = true;
		try {
			return await answer();
		} finally {
			this.asking = false;
			for (const message of this.held.splice(0)) this.output.printStyled(message);
			if (this.turnActive) this.spinner.startSpinner(this.progress.spinnerDescription());
		}
	}

	private readonly onCancel = (): void => {
		if (this.turnActive) {
			this.loop.cancel();
			return;
		}

		const now = Date.now();
		if (
			this.cancelRequestedAt !== undefined &&
			now - this.cancelRequestedAt < exitConfirmationWindowMs
		) {
			this.cancelRequestedAt = undefined;
			this.loop.cancel();
			return;
		}

		this.cancelRequestedAt = now;
		this.output.print('Press Ctrl+C again to exit.');
	};

	private readonly callback = (item: ProgressEvent): void => {
		if (item.type === 'turnStarted') {
			this.turnActive = true;
			this.progress.reset();
			this.spinner.startSpinner();
			return;
		}
		if (item.type === 'turnEnded') {
			this.turnActive = false;
			this.progress.reset();
			this.spinner.stopSpinner();
			return;
		}

		const message = this.progress.format(item);
		if (this.asking) {
			if (message) this.held.push(message);
			return;
		}
		if (message) {
			this.spinner.stopSpinner();
			this.output.printStyled(message);
		}
		this.spinner.startSpinner(this.progress.spinnerDescription());
	};

	/**
	 * Closes the session when whoever read its output is gone, such as a `tee` that the same Ctrl+C
	 * ended: nobody would see another prompt.
	 */
	private readonly onOutputError = (error: NodeJS.ErrnoException): void => {
		if (error.code !== 'EPIPE') throw error;
		this.loop.cancel();
		this.promptEmitter.close();
	};

	/** Runs the session and returns the exit code for the process. */
	async start(): Promise<number> {
		// Kept after the session ends, since its last line can fail too.
		process.stdout.on('error', this.onOutputError);
		// An open readline interface keeps the process alive, so it closes on failure too.
		try {
			return (await this.loop.start()) === 'failed' ? 1 : 0;
		} finally {
			this.loop.close();
		}
	}
}
