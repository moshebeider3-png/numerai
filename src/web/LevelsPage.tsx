import { TextEncoder as NumeraiTextEncoder } from '../engine/index.js';
import { LEVEL_CHALLENGES } from './levels.js';

const encoder = new NumeraiTextEncoder();

interface LevelsPageProps {
  completedIds: readonly string[];
  activeChallengeId: string | null;
  onStart: (challengeId: string) => void;
}

export function LevelsPage({ completedIds, activeChallengeId, onStart }: LevelsPageProps) {
  const completed = new Set(completedIds);
  const solvedCount = LEVEL_CHALLENGES.filter(challenge => completed.has(challenge.id)).length;
  return <section className="levels-page" aria-labelledby="levels-heading">
    <div className="levels-overview">
      <div>
        <span className="eyebrow">LEARNING PATH</span>
        <h2 id="levels-heading">Conversation challenges</h2>
        <p>Use your own network to turn each prompt into the exact reply. Nothing trains automatically: adjust your model, run the message, and inspect the real calculation.</p>
      </div>
      <div className="levels-progress" aria-label={`${solvedCount} of ${LEVEL_CHALLENGES.length} levels completed`}>
        <div><strong>{solvedCount}<span> / {LEVEL_CHALLENGES.length}</span></strong><small>levels solved</small></div>
        <div className="levels-progress-track" role="progressbar" aria-label="Level progress" aria-valuemin={0} aria-valuemax={LEVEL_CHALLENGES.length} aria-valuenow={solvedCount}><span style={{ width: `${(solvedCount / LEVEL_CHALLENGES.length) * 100}%` }} /></div>
      </div>
    </div>
    <p className="levels-exact-note"><strong>Exact match:</strong> capitalization, spaces, and punctuation all count. Levels stay open, so you can try them in any order.</p>
    <div className="levels-grid">
      {LEVEL_CHALLENGES.map(challenge => {
        const isComplete = completed.has(challenge.id);
        const isActive = activeChallengeId === challenge.id;
        const tokenCount = encoder.encode(challenge.target).length;
        return <article className={`level-card${isComplete ? ' complete' : ''}${isActive ? ' active' : ''}`} key={challenge.id}>
          <div className="level-card-heading">
            <span className="level-number">{String(challenge.level).padStart(2, '0')}</span>
            <div><span className="level-difficulty">{challenge.difficulty} <i /> Level {challenge.level}</span><h3>{challenge.title}</h3></div>
            <span className={`level-status${isComplete ? ' solved' : ''}`} aria-label={isComplete ? 'Completed' : isActive ? 'Selected in chat' : 'Not completed'}>{isComplete ? 'Solved' : isActive ? 'In chat' : 'Open'}</span>
          </div>
          <p className="level-description">{challenge.description}</p>
          <div className="level-prompt-pair" aria-label={`Input ${challenge.input}; target reply ${challenge.target}`}>
            <div><span>You send</span><code>{challenge.input}</code></div><span className="level-arrow" aria-hidden="true">→</span><div className="level-target"><span>Target reply</span><code>{challenge.target}</code></div>
          </div>
          <details className="level-hints"><summary>Optional hints</summary><ol>{challenge.hints.map((hint, index) => <li key={index}>{hint}</li>)}</ol></details>
          <div className="level-card-footer"><span>{tokenCount} output {tokenCount === 1 ? 'token' : 'tokens'}</span><button type="button" className={isComplete ? 'secondary-button' : 'primary-button'} onClick={() => onStart(challenge.id)}>{isComplete ? 'Practice again' : isActive ? 'Continue in chat' : 'Start level'} <span aria-hidden="true">→</span></button></div>
        </article>;
      })}
    </div>
  </section>;
}
