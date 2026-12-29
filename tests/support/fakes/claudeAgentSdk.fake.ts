/**
 * Stands in for `@anthropic-ai/claude-agent-sdk`, the Claude provider boundary. The integration
 * project aliases the SDK to this module, so the real harness engine runs against scripted turns.
 */

type Message = Record<string, unknown>;

interface QueryCall {
	prompt: string;
	options: Record<string, unknown>;
}

interface ToolCall {
	name: string;
	input: Record<string, unknown>;
}

type PreToolUse = (input: Record<string, unknown>) => Promise<{
	hookSpecificOutput?: { permissionDecision?: string; permissionDecisionReason?: string };
}>;

interface ScriptedTurn {
	/** A call is answered as Claude Code would: refused by a hook, or completed. */
	messages: (Message | { call: ToolCall })[];
	runUntilClosed: boolean;
}

const sessionId = 'claude-session-1';
const turns: ScriptedTurn[] = [];
const calls: QueryCall[] = [];
const refusals: (string | undefined)[] = [];

class ScriptedQuery implements AsyncIterable<Message> {
	readonly #turn: ScriptedTurn;
	readonly #options: Record<string, unknown>;
	#closed = false;
	#release: (() => void) | undefined;

	constructor(turn: ScriptedTurn, options: Record<string, unknown>) {
		this.#turn = turn;
		this.#options = options;
	}

	async *[Symbol.asyncIterator](): AsyncGenerator<Message> {
		for (const [index, message] of this.#turn.messages.entries()) {
			if ('call' in message) yield* this.#answer(message.call as ToolCall, `call-${String(index)}`);
			else yield message;
		}
		if (this.#turn.runUntilClosed && !this.#closed) {
			await new Promise<void>(resolve => {
				this.#release = resolve;
			});
		}
	}

	async *#answer({ name, input }: ToolCall, id: string): AsyncGenerator<Message> {
		yield assistant([{ type: 'tool_use', id, name, input }]);
		const refusal = await this.#refusal(name, input);
		refusals.push(refusal);
		yield {
			type: 'user',
			session_id: sessionId,
			message: {
				role: 'user',
				content: [
					{
						type: 'tool_result',
						tool_use_id: id,
						is_error: refusal !== undefined,
						content: refusal ?? 'the result',
					},
				],
			},
		};
	}

	async #refusal(name: string, input: Record<string, unknown>): Promise<string | undefined> {
		const { PreToolUse = [] } = (this.#options.hooks ?? {}) as {
			PreToolUse?: { hooks: PreToolUse[] }[];
		};
		for (const hook of PreToolUse.flatMap(({ hooks }) => hooks)) {
			const { hookSpecificOutput } = await hook({
				hook_event_name: 'PreToolUse',
				tool_name: name,
				tool_input: input,
			});
			if (hookSpecificOutput?.permissionDecision === 'deny') {
				return hookSpecificOutput.permissionDecisionReason ?? '';
			}
		}
		return undefined;
	}

	// Like the SDK, closing ends the stream: no further messages, and no error.
	close(): void {
		this.#closed = true;
		this.#release?.();
	}
}

export function query({
	prompt,
	options = {},
}: {
	prompt: string;
	options?: Record<string, unknown>;
}): ScriptedQuery {
	calls.push({ prompt, options });
	const turn = turns.shift();
	if (!turn) {
		throw new Error('No Claude turn was scripted for this call');
	}
	return new ScriptedQuery(turn, options);
}

function assistant(content: Message[]): Message {
	return { type: 'assistant', session_id: sessionId, message: { content } };
}

export const claudeSdk = {
	/** Every `query` call the harness made, in order. */
	calls: calls as readonly QueryCall[],

	/** Why each scripted call was refused, or undefined for one that completed, in order. */
	refusals: refusals as readonly (string | undefined)[],

	/**
	 * Scripts a successful turn: optional reasoning, tool calls and a compaction, the answer, then
	 * the result with usage.
	 */
	respond(
		answer: string,
		{
			reasoning,
			calls: toolCalls = [],
			compactedFrom,
		}: { reasoning?: string; calls?: ToolCall[]; compactedFrom?: number } = {},
	): void {
		turns.push({
			runUntilClosed: false,
			messages: [
				...(reasoning ? [assistant([{ type: 'thinking', thinking: reasoning }])] : []),
				...toolCalls.map(call => ({ call })),
				...(compactedFrom === undefined
					? []
					: [
							{
								type: 'system',
								subtype: 'compact_boundary',
								session_id: sessionId,
								compact_metadata: { trigger: 'auto', pre_tokens: compactedFrom },
							},
						]),
				assistant([{ type: 'text', text: answer }]),
				{
					type: 'result',
					subtype: 'success',
					session_id: sessionId,
					result: answer,
					usage: {
						input_tokens: 120,
						cache_read_input_tokens: 900,
						cache_creation_input_tokens: 60,
						output_tokens: 30,
					},
					duration_ms: 1500,
				},
			],
		});
	},

	/** Scripts a turn the SDK reports as failed, which the harness classifies as recoverable. */
	fail(toolCalls: ToolCall[] = []): void {
		turns.push({
			runUntilClosed: false,
			messages: [
				...toolCalls.map(call => ({ call })),
				{
					type: 'result',
					subtype: 'error_during_execution',
					session_id: sessionId,
					stop_reason: null,
					terminal_reason: 'error',
					errors: ['overloaded'],
					usage: { input_tokens: 10, output_tokens: 0 },
				},
			],
		});
	},

	/** Scripts a turn that reasons and then keeps running until the harness closes the stream. */
	runUntilClosed(): void {
		turns.push({
			runUntilClosed: true,
			messages: [assistant([{ type: 'thinking', thinking: 'reading the repository' }])],
		});
	},

	reset(): void {
		turns.length = 0;
		calls.length = 0;
		refusals.length = 0;
	},
};
