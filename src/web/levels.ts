export interface LevelChallenge {
  id: string;
  level: number;
  title: string;
  difficulty: string;
  input: string;
  target: string;
  description: string;
  hints: readonly string[];
}

export interface ChatChallenge {
  id: string;
  title: string;
  input: string;
  target: string;
  level?: number;
}

export const LEVEL_CHALLENGES: readonly LevelChallenge[] = [
  {
    id: 'hello-hi', level: 1, title: 'Return a greeting', difficulty: 'Starter',
    input: 'hello', target: 'hi', description: 'Make a one word reply.',
    hints: [
      'This reply is one vocabulary token long, so one output neuron is enough.',
      'The chat can show the token ID for “hi”. Adjust the output neuron until its value rounds to that ID.',
    ],
  },
  {
    id: 'hello-hello-mark', level: 2, title: 'Add a little warmth', difficulty: 'Easy',
    input: 'hello', target: 'hello!', description: 'Keep the greeting and add punctuation.',
    hints: [
      'The exclamation mark is its own token. The target needs two output values.',
      'Spaces count as tokens too, but this target has no space between its word and punctuation.',
    ],
  },
  {
    id: 'hello-there-mark', level: 3, title: 'Use two words', difficulty: 'Easy',
    input: 'hello', target: 'hi there!', description: 'Return a short greeting with a second word.',
    hints: [
      'The space between the words is part of the numerical sequence.',
      'The target contains four tokens: a word, a space, another word, and punctuation.',
    ],
  },
  {
    id: 'help-helpful', level: 4, title: 'Offer help', difficulty: 'Growing',
    input: 'help', target: 'I can help.', description: 'Turn a one word request into a helpful reply.',
    hints: [
      'The capital “I”, both spaces, and the period each need their own token ID.',
      'This reply needs six output neurons for this one-token input. Use the encoder in Chat to inspect its token sequence.',
    ],
  },
  {
    id: 'hello-follow-up', level: 5, title: 'Ask a follow-up', difficulty: 'Stretch',
    input: 'hello', target: 'hello, how are you?', description: 'Preserve the comma, spaces, and question mark.',
    hints: [
      'Punctuation and spaces are tokens, just like words. Match the target exactly.',
      'There are nine output tokens. Expand the calculation to compare each generated ID with the target encoding.',
    ],
  },
  {
    id: 'hello-full-reply', level: 6, title: 'Make a full greeting', difficulty: 'Challenge',
    input: 'hello', target: 'hi there, how can I help you?', description: 'Build the longer reply from the challenge example.',
    hints: [
      'Keep every space and punctuation mark in place; the comparison is exact.',
      'This reply is 15 tokens long. Give the final layer enough output neurons, then tune each output to the corresponding token ID.',
    ],
  },
];

const LEGACY_CHAT_CHALLENGES: readonly ChatChallenge[] = [
  { id: 'hi-hello', title: 'Answer the greeting', input: 'hi', target: 'hello' },
  { id: 'good-yes', title: 'Reply positively', input: 'good', target: 'yes' },
];

export function getChatChallenge(id: string | undefined): ChatChallenge | undefined {
  if (!id) return undefined;
  return LEVEL_CHALLENGES.find(challenge => challenge.id === id)
    ?? LEGACY_CHAT_CHALLENGES.find(challenge => challenge.id === id);
}

export function getLevelChallenge(id: string | null): LevelChallenge | undefined {
  return LEVEL_CHALLENGES.find(challenge => challenge.id === id);
}
