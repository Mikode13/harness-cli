import { clearLine, cursorTo } from 'node:readline';

/**
 * One spinner frame, cut to the terminal's width: a longer one would wrap, and clearing the line
 * would leave its first part behind. An unknown width is left unbounded, since there is no safe
 * limit to apply.
 */
export function formatSpinnerLine(
	icon: string,
	description: string | undefined,
	columns: number | undefined,
): string {
	const line = description ? `${icon} ${description}` : icon;
	if (columns === undefined) return line;

	const width = Number.isFinite(columns) ? Math.max(0, Math.floor(columns)) : 0;
	return Array.from(line).slice(0, width).join('');
}

export class Spinner {
	private spinnerFrames: string[];
	private spinnerFrame: number;
	private spinnerInterval: NodeJS.Timeout | undefined;
	private description: string | undefined;

	constructor(spinnerFrames = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏']) {
		this.spinnerFrames = spinnerFrames;
		this.spinnerFrame = 0;
	}

	/** Starts the spinner, or changes what a running one describes. */
	startSpinner(description?: string): void {
		this.description = description;
		this.spinnerInterval ??= setInterval(() => {
			cursorTo(process.stdout, 0);
			clearLine(process.stdout, 0);
			process.stdout.write(
				formatSpinnerLine(
					this.spinnerFrames[this.spinnerFrame % this.spinnerFrames.length] ?? '',
					this.description,
					process.stdout.columns,
				),
			);
			this.spinnerFrame++;
		}, 80);
	}

	stopSpinner(): void {
		clearInterval(this.spinnerInterval);
		this.spinnerInterval = undefined;
		this.description = undefined;
		cursorTo(process.stdout, 0);
		clearLine(process.stdout, 0);
	}
}
