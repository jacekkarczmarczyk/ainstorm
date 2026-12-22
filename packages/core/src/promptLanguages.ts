import type { TaskStatus } from './model.ts';
import { en } from './promptLanguages/en.ts';
import { de } from './promptLanguages/de.ts';
import { fr } from './promptLanguages/fr.ts';
import { es } from './promptLanguages/es.ts';
import { ptBR } from './promptLanguages/pt-BR.ts';
import { it } from './promptLanguages/it.ts';
import { nl } from './promptLanguages/nl.ts';
import { pl } from './promptLanguages/pl.ts';
import { uk } from './promptLanguages/uk.ts';
import { cs } from './promptLanguages/cs.ts';
import { sv } from './promptLanguages/sv.ts';
import { tr } from './promptLanguages/tr.ts';
import { ja } from './promptLanguages/ja.ts';
import { ko } from './promptLanguages/ko.ts';
import { zhCN } from './promptLanguages/zh-CN.ts';

/**
 * Sentences of the prompts copied from the UI into a session, one set per language. Placeholders in braces are filled
 * by buildPrompt with values it has already made safe (quoted, one line); the logic of each prompt stays in prompts.ts.
 */
export interface PromptPhrases {
  /** Native name, for the language picker */
  name: string;
  /** Quotation marks around task titles */
  quotes: readonly [string, string];
  status: Record<TaskStatus, string>;
  statusChanged: string;
  deleted: string;
  deletedWithSubtasks: string;
  dropped: string;
  run: string;
  /** Run sent to a session busy with another task: it takes this one up next */
  runNext: string;
  pause: string;
  goAhead: string;
  focus: string;
  promote: string;
  moved: string;
  under: string;
  topLevel: string;
  wasUnder: string;
  wasTopLevel: string;
  answer: string;
  recheck: string;
  runManyIntro: string;
  runManyOutro: string;
  commitSet: string;
  commitRemoved: string;
  issueCreate: string;
  issueClose: string;
  issueCreateDraft: string;
  criteriaMarked: string;
  criterionMet: string;
  criterionNotMet: string;
  checkCriteria: string;
  statusMany: string;
  statusManyItem: string;
  statusManyDropped: string;
  statusManyOther: string;
  moveMany: string;
  moveManyOutro: string;
  typeMany: string;
  areaAdded: string;
  areaRemoved: string;
  /** Tasks moved to this session from {from}, by the map */
  transferIn: string;
  /** The prompt pasted into the session that takes the tasks over: the map moves them when it arrives */
  transferNew: string;
  transferInOutro: string;
  /** Tasks moved from this session to {to} */
  transferOut: string;
  transferOutOutro: string;
  /** The prompt starting a task in a new session, a spinoff of {session}; {task} is its reference */
  spinOff: string;
  decideYes: string;
  decideNo: string;
  /** The user's own answer to a decision, quoted */
  decideAnswer: string;
  note: string;
  created: string;
  createdRun: string;
  edited: string;
}

/** Languages of the prompts; English is the default. Translations are plain and meant for Claude, not polished copy. */
export const PROMPT_PHRASES = { en, de, fr, es, 'pt-BR': ptBR, it, nl, pl, uk, cs, sv, tr, ja, ko, 'zh-CN': zhCN } as const;
export type PromptLanguage = keyof typeof PROMPT_PHRASES;
export const PROMPT_LANGUAGES = Object.keys(PROMPT_PHRASES) as PromptLanguage[];
export const isPromptLanguage = (value: unknown): value is PromptLanguage => typeof value === 'string' && Object.hasOwn(PROMPT_PHRASES, value);
