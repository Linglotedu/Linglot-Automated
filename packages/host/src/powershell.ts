/** `powershell -Command -`: the script is read from stdin, so no value ever appears on a command line. */
export const PS_ARGS = ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", "-"];

/**
 * The stdin text for PS_ARGS. In `-Command -` mode PowerShell runs input line by line and waits for a blank line before
 * it runs a statement that spans several lines (a here-string, a multi-line block); without one, that statement and
 * everything after it silently never run and the exit code is still 0. Every script therefore ends with a blank line,
 * and callers must still treat an empty answer as a failure.
 */
export function psInput(lines: string[]): string {
  return `${lines.join("\n").replace(/\n*$/, "")}\n\n`;
}
