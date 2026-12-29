import { createAgent } from '@mikode13/harness';
import type { AgentResponse } from '@mikode13/harness';
import { ProgressEventFormatter } from './progressEventFormatter.ts';
import { CliUsageError } from './errors.ts';
import { parseHarnessArgs } from './agentOptions.ts';
import { readPromptFile } from './promptInput.ts';
import { ReadRecord } from './readRecord.ts';

function getAgentsConfig(args: readonly string[]) {
	const { options, positionals } = parseHarnessArgs(args, { allowPositionals: true });
	const { provider, model, reasoningEffort, autoApprove, promptFile, readOnly } = options;

	if (!provider) {
		throw new CliUsageError('Agent is a required argument');
	}

	const [prompt, ...extraPrompts] = positionals;

	if (promptFile !== undefined && positionals.length > 0) {
		throw new CliUsageError(
			'Provide the prompt either positionally or with --prompt-file, not both',
		);
	}

	if (extraPrompts.length > 0) {
		throw new CliUsageError('Expected a single prompt. Quote it as one argument.');
	}

	if (promptFile === '') {
		throw new CliUsageError('--prompt-file requires a path or - for stdin');
	}

	if (promptFile === undefined && (!prompt || prompt.trim() === '')) {
		throw new CliUsageError("The prompt can't be empty");
	}

	if (readOnly === '') {
		throw new CliUsageError('--read-only requires the path of a folder');
	}

	// The harness would ignore the bypass; a caller who asks for both is mistaken about one.
	if (readOnly !== undefined && autoApprove) {
		throw new CliUsageError('--read-only and --auto-approve cannot be used together');
	}

	return { provider, model, reasoningEffort, autoApprove, prompt, promptFile, readOnly };
}

function serializeResponse({ duration, tokens, response }: AgentResponse, read?: ReadRecord) {
	return JSON.stringify({
		duration,
		// `null`, not zeros: a provider that reported no usage would look like a free run.
		tokens: tokens
			? {
					inputTokens: tokens.inputTokens,
					readCacheTokens: tokens.readCacheTokens,
					writtenCacheTokens: tokens.writtenCacheTokens,
					outputTokens: tokens.outputTokens,
				}
			: null,
		response,
		...(read ? { filesRead: read.filesRead, compactions: read.compactions } : {}),
	});
}

export async function start(args: readonly string[]) {
	const {
		provider,
		autoApprove,
		model,
		prompt: positionalPrompt,
		promptFile,
		readOnly,
		reasoningEffort,
	} = getAgentsConfig(args);
	// A script or a CI log reads this progress, so it is not styled.
	const progress = new ProgressEventFormatter({ style: (_format, text) => text });

	// Ctrl+C sends SIGINT and a cancelled CI job sends SIGTERM. `once` leaves a second signal to
	// Node's default handler, so a run that ignores the abort can still be killed.
	const abortController = new AbortController();

	const abort = (): void => {
		abortController.abort();
	};
	process.once('SIGINT', abort);
	process.once('SIGTERM', abort);

	try {
		const prompt =
			promptFile === undefined
				? positionalPrompt
				: await readPromptFile(promptFile, abortController.signal);
		if (prompt === undefined || prompt.trim() === '') {
			throw new CliUsageError("The prompt can't be empty");
		}

		const aiAgent = createAgent(provider, {
			model,
			reasoningEffort,
			autoApprove,
			...(readOnly === undefined ? {} : { readOnly: { root: readOnly } }),
		});
		const read = readOnly === undefined ? undefined : new ReadRecord(readOnly);
		// Neither `approve` nor `ask`: nobody is present to answer.
		const response = await aiAgent.run(prompt, {
			signal: abortController.signal,
			onProgress: item => {
				read?.observe(item);
				const message = progress.format(item);
				if (message) {
					process.stderr.write(`${message}\n`);
				}
			},
		});

		// A cancellation that arrives as the run completes is still reported as one.
		abortController.signal.throwIfAborted();

		// Written as it is, not through `Output`, which removes the control characters of what it
		// prints: they are part of the response, and removing one could cut the JSON.
		process.stdout.write(`${serializeResponse(response, read)}\n`);
	} finally {
		process.off('SIGINT', abort);
		process.off('SIGTERM', abort);
	}
}
