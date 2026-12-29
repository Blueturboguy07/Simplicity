/* A typed server address is checked before it is saved. "http://localhost:/11434"
   parses as port 80 with the path /11434, so the app talked to the wrong port and
   could not say why. Stored addresses are not checked at start. */
export class BaseURLError extends Error {}

export const checkBaseURL = (value: unknown) => {
  if (!value) return; /* a missing address is each provider's own rule */

  const url = String(value).trim();
  const example = 'Example: http://localhost:11434';

  if (!/^https?:\/\/[^/]/i.test(url) || !URL.canParse(url))
    throw new BaseURLError(
      `The Base URL must be a full address that starts with http:// or https://. ${example}`,
    );

  if (/^https?:\/\/[^/?#]*:\/+\d+\/?($|[/?#])/i.test(url))
    throw new BaseURLError(
      `The Base URL has a slash between ":" and the port number. Remove that slash. ${example}`,
    );
};
