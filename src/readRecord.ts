import { realpathSync } from 'node:fs';
import { relative, sep } from 'node:path';
import type { ProgressEvent } from '@mikode13/harness';

/**
 * What a run held to a folder read of it, taken from the calls that completed and not from what
 * the agent says it read.
 */
export class ReadRecord {
	private readonly root: string;
	private readonly files = new Set<string>();
	private compacted = 0;

	/** `root` must exist: the harness has already refused one that does not. */
	constructor(root: string) {
		this.root = realPath(root);
	}

	observe(event: ProgressEvent): void {
		if (event.type === 'compaction') this.compacted += 1;
		if (event.type !== 'tool' || event.file === undefined) return;
		// The real path, so a file read through a link inside the folder is the one it leads to.
		this.files.add(relative(this.root, realPath(event.file)).split(sep).join('/'));
	}

	/** Every file read, whole or in part, relative to the folder. */
	get filesRead(): string[] {
		return [...this.files].sort();
	}

	/** How many times the context was compacted. */
	get compactions(): number {
		return this.compacted;
	}
}

function realPath(path: string): string {
	try {
		// Native, as the harness's own: the other keeps the letter case it is given.
		return realpathSync.native(path);
	} catch {
		// Removed since it was read: it was read all the same.
		return path;
	}
}
