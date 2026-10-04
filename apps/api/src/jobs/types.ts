import type { CatalogImportBody } from '@rewatch/contracts';
import type { Transaction } from '../db/client';

/** Every background job the system knows about. */
export const JobName = {
  /** Emails for auth flows; link tokens are minted by the worker, never stored in the job. */
  AuthMail: 'auth.mail',
  /** Tells a person by email about a decision on their account (a warning, a suspension, a ban); carries the decision's id only. */
  ModerationMail: 'moderation.mail',
  /** Hard-deletes accounts whose deletion grace period has passed (scheduled). */
  AccountPurge: 'account.purge',
  /** Removes expired sessions, tokens and throttle rows (scheduled). */
  AuthCleanup: 'auth.cleanup',
  /** Fetches one work from a provider and imports it (retried while the provider is down). */
  CatalogImport: 'catalog.import',
  /** Works through the films of one history import (a Letterboxd export) in slices; carries the import's id only. */
  ImportRun: 'import.run',
  /** Enqueues re-imports of stale works and prunes the provider fetch log (scheduled). */
  CatalogRefresh: 'catalog.refresh',
  /** Recomputes follower/following counters from the graph and fixes drift (scheduled). */
  SocialReconcile: 'social.reconcile',
  /** Recomputes popularity, acclaim and trending scores for Explore and Browse (scheduled hourly). */
  DiscoveryScores: 'discovery.scores',
  /** Recomputes rating/completion/backlog aggregates and series progress, repairing drift (scheduled). */
  TrackingReconcile: 'tracking.reconcile',
  /**
   * Rebuilds the statistics of people who have no valid baseline yet (existing accounts, after a merge
   * of works or a fault), then re-checks those checked longest ago, repairing any difference (scheduled).
   */
  StatisticsReconcile: 'statistics.reconcile',
  /** Works out the taste profile of people whose statistics changed since their last one (scheduled every 15 minutes). */
  TasteRefresh: 'taste.refresh',
  /** Counts how many people have each trait afresh, re-works the oldest profiles and drops old match caches (scheduled nightly). */
  TasteMaintain: 'taste.maintain',
  /** Works every title's moods out from its genres and counts the votes people gave them afresh, writing only what changed (scheduled hourly). */
  MoodsRefresh: 'moods.refresh',
  /** Drops picks that were worked out long ago and nobody has opened since (scheduled nightly). */
  RecommendationsMaintain: 'recommendations.maintain',
  /**
   * Repairs review, comment, list and activity counters, removes old tombstones and
   * activities and notifications whose subject is gone, applies notification retention
   * and deletes old resolved reports (scheduled).
   */
  ConversationMaintain: 'conversation.maintain',
} as const;

export type JobName = (typeof JobName)[keyof typeof JobName];

export type AuthMailJob =
  | { kind: 'verify_email' | 'password_changed'; userId: string }
  /** Resolved by email in the worker so the API does identical work for unknown addresses. */
  | { kind: 'password_reset_request'; email: string; ip: string }
  | { kind: 'change_email'; userId: string; newEmail: string }
  | { kind: 'email_changed'; userId: string; previousEmail: string };

export interface JobPayloads {
  'auth.mail': AuthMailJob;
  'moderation.mail': { actionId: string };
  'account.purge': Record<string, never>;
  'auth.cleanup': Record<string, never>;
  'catalog.import': CatalogImportBody;
  'import.run': { importId: string };
  'catalog.refresh': Record<string, never>;
  'social.reconcile': Record<string, never>;
  'discovery.scores': Record<string, never>;
  'tracking.reconcile': Record<string, never>;
  'statistics.reconcile': Record<string, never>;
  'taste.refresh': Record<string, never>;
  'taste.maintain': Record<string, never>;
  'moods.refresh': Record<string, never>;
  'recommendations.maintain': Record<string, never>;
  'conversation.maintain': Record<string, never>;
}

export interface SendJobOptions {
  /** Enqueue inside this transaction: the job exists only if the transaction commits. */
  tx?: Transaction;
}

export interface JobQueue {
  send<N extends JobName>(name: N, data: JobPayloads[N], options?: SendJobOptions): Promise<void>;
}

export type JobHandlers = { [N in JobName]: (data: JobPayloads[N]) => Promise<void> };
