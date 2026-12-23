// Stands in for the Claude API in end-to-end tests, so they need no key and cost nothing.
// It cites the first LDL result for a question about LDL, and finds nothing for anything else.
import { createServer } from 'node:http';

function reply(prompt) {
  const question = prompt.split('<question>').at(-1);
  const match = /\[(R\d+)\] Low Density[^|]*: ([\d.]+)/.exec(prompt);
  const found = Boolean(match) && question.includes('LDL');
  const statements = found
    ? [
        { text: `Your most recent LDL cholesterol was ${match[2]} mg/dL.`, sources: [match[1]] },
        // This number isn't in the record, so the app must drop the statement.
        { text: 'Your LDL cholesterol was 987 mg/dL.', sources: [match[1]] },
      ]
    : [];
  return { statements, missing: !found, asks_for_advice: false, urgent: false };
}

createServer(async (request, response) => {
  let body = '';
  for await (const chunk of request) body += chunk;
  const { model, messages } = JSON.parse(body);
  response.writeHead(200, { 'content-type': 'application/json' });
  response.end(
    JSON.stringify({
      id: 'msg_stub',
      type: 'message',
      role: 'assistant',
      model,
      content: [{ type: 'text', text: JSON.stringify(reply(messages.at(-1).content.map((block) => block.text).join('\n'))) }],
      stop_reason: 'end_turn',
      stop_sequence: null,
      usage: { input_tokens: 1000, output_tokens: 100 },
    }),
  );
}).listen(9000);
