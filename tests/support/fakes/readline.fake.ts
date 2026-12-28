import { vi } from 'vitest';

/**
 * Stands in for a `node:readline` interface on a terminal, the interactive session's outer
 * boundary: it answers prompts with typed lines and delivers Ctrl+C.
 */
export class FakeTerminal {
	readonly terminal = true;
	/** Nothing is ever typed without Enter. */
	readonly line = '';
	/** Every prompt the session showed, in order. */
	readonly prompts: string[] = [];
	closed = false;
	#prompt = '';
	#waiting = false;
	readonly #typed: string[] = [];
	readonly #listeners = new Map<string, ((line: string) => void)[]>();

	/** Types a line: it answers the pending prompt, or the next one. */
	type(line: string): void {
		if (!this.#waiting) {
			this.#typed.push(line);
			return;
		}
		this.#waiting = false;
		this.#emit('line', line);
	}

	pressCtrlC(): void {
		this.#emit('SIGINT');
	}

	/** Resolves once the session has shown its `count`-th prompt and is waiting for input. */
	async waitForPrompt(count: number): Promise<void> {
		await vi.waitFor(() => {
			if (this.prompts.length < count || !this.#waiting) {
				throw new Error(`The session is not waiting at prompt ${String(count)}`);
			}
		});
	}

	setPrompt(prompt: string): void {
		this.#prompt = prompt;
	}

	prompt(): void {
		this.prompts.push(this.#prompt);
		this.#waiting = true;
		const typed = this.#typed.shift();
		if (typed !== undefined) this.type(typed);
	}

	on(event: string, listener: (line: string) => void): this {
		this.#listeners.set(event, [...(this.#listeners.get(event) ?? []), listener]);
		return this;
	}

	off(event: string, listener: (line: string) => void): this {
		const listeners = this.#listeners.get(event) ?? [];
		this.#listeners.set(
			event,
			listeners.filter(other => other !== listener),
		);
		return this;
	}

	close(): void {
		this.closed = true;
		this.#emit('close');
	}

	#emit(event: string, line = ''): void {
		for (const listener of this.#listeners.get(event) ?? []) listener(line);
	}
}

let terminal = new FakeTerminal();

/** Gives the next session a fresh terminal. */
export function useTerminal(): FakeTerminal {
	terminal = new FakeTerminal();
	return terminal;
}

export const createInterface = vi.fn(() => terminal);
