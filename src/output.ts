export interface IOutput {
	print(message: string): void;
	/** Progress that was cleaned of control sequences before it was styled, so its styles stay. */
	printStyled(message: string): void;
	/** A failure the user should see, such as a turn that could not complete. */
	printError(error: unknown): void;
}
