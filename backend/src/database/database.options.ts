import type { DataSourceOptions } from 'typeorm';
import { readFileSync } from 'node:fs';
import { User } from './entities/user.entity.js';
import { InitialUsers1794480000000 } from './migrations/1794480000000-initial-users.js';
import { AuthSessions1794480100000 } from './migrations/1794480100000-auth-sessions.js';
import { Families1794480200000 } from './migrations/1794480200000-families.js';
import { ChildrenSupplies1794480300000 } from './migrations/1794480300000-children-supplies.js';
import { Catalog1794480400000 } from './migrations/1794480400000-catalog.js';
import { CatalogItem } from './entities/catalog-item.entity.js';
import { UserPreferences1794480500000 } from './migrations/1794480500000-user-preferences.js';
import { Media1794480600000 } from './migrations/1794480600000-media.js';
import { PlayRecommendations1794480700000 } from './migrations/1794480700000-play-recommendations.js';
import { Activities1794480800000 } from './migrations/1794480800000-activities.js';
import { StoryCasting1794480900000 } from './migrations/1794480900000-story-casting.js';
import { VoiceProfiles1794481000000 } from './migrations/1794481000000-voice-profiles.js';
import { StoryJobs1794481100000 } from './migrations/1794481100000-story-jobs.js';
import { StoryPlayback1794481200000 } from './migrations/1794481200000-story-playback.js';
import { AccountDeletions1794481300000 } from './migrations/1794481300000-account-deletions.js';
import { PublicReviews1794481400000 } from './migrations/1794481400000-public-reviews.js';
import { ReviewMembership1794481500000 } from './migrations/1794481500000-review-membership.js';
import { ReviewHelpful1794481600000 } from './migrations/1794481600000-review-helpful.js';
import { ReviewModeration1794481700000 } from './migrations/1794481700000-review-moderation.js';
import { PublicMediaCleanup1794481800000 } from './migrations/1794481800000-public-media-cleanup.js';
import { PlaceResearch1794481900000 } from './migrations/1794481900000-place-research.js';
import { InviteProfile1794482000000 } from './migrations/1794482000000-invite-profile.js';
import { FamilyPlaceFavorites1794482100000 } from './migrations/1794482100000-family-place-favorites.js';
import { IdentityRecovery1794482200000 } from './migrations/1794482200000-identity-recovery.js';
import { ActivityParticipants1794482400000 } from './migrations/1794482400000-activity-participants.js';
import { GoogleBrowser1794482300000 } from './migrations/1794482300000-google-browser.js';

export function databaseOptions(
  env: Record<string, unknown>,
): Extract<DataSourceOptions, { type: 'postgres' }> {
  const url = env.DATABASE_URL;
  if (typeof url !== 'string' || !url)
    throw new Error('DATABASE_URL is required');
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error('DATABASE_URL must be a PostgreSQL URL');
  }
  if (
    !['postgres:', 'postgresql:'].includes(parsed.protocol) ||
    !parsed.hostname ||
    parsed.pathname.length < 2
  ) {
    throw new Error('DATABASE_URL must specify a PostgreSQL host and database');
  }
  // Keep TLS policy explicit: URL query parameters must not silently override it.
  if (
    [...parsed.searchParams.keys()].some((key) =>
      key.toLowerCase().startsWith('ssl'),
    )
  ) {
    throw new Error(
      'Configure TLS with DATABASE_SSL rather than URL parameters',
    );
  }
  const ssl = env.DATABASE_SSL ?? 'false';
  if (ssl !== 'true' && ssl !== 'false')
    throw new Error('DATABASE_SSL must be true or false');
  if (env.NODE_ENV === 'production' && ssl !== 'true')
    throw new Error('Production database requires TLS');
  const caFile = env.DATABASE_CA_FILE;
  if (caFile !== undefined && (typeof caFile !== 'string' || !caFile))
    throw new Error('DATABASE_CA_FILE must be a nonempty certificate path');
  return {
    type: 'postgres',
    url,
    ssl:
      ssl === 'true'
        ? {
            rejectUnauthorized: true,
            ...(caFile ? { ca: readFileSync(caFile as string, 'utf8') } : {}),
          }
        : false,
    uuidExtension: 'pgcrypto',
    installExtensions: false,
    entities: [User, CatalogItem],
    migrations: [
      InitialUsers1794480000000,
      AuthSessions1794480100000,
      Families1794480200000,
      ChildrenSupplies1794480300000,
      Catalog1794480400000,
      UserPreferences1794480500000,
      Media1794480600000,
      PlayRecommendations1794480700000,
      Activities1794480800000,
      StoryCasting1794480900000,
      VoiceProfiles1794481000000,
      StoryJobs1794481100000,
      StoryPlayback1794481200000,
      AccountDeletions1794481300000,
      PublicReviews1794481400000,
      ReviewMembership1794481500000,
      ReviewHelpful1794481600000,
      ReviewModeration1794481700000,
      PublicMediaCleanup1794481800000,
      PlaceResearch1794481900000,
      InviteProfile1794482000000,
      FamilyPlaceFavorites1794482100000,
      IdentityRecovery1794482200000,
      GoogleBrowser1794482300000,
      ActivityParticipants1794482400000,
    ],
    synchronize: false,
    migrationsRun: false,
    migrationsTransactionMode: 'all',
    logging: false,
    connectTimeoutMS: 5000,
    poolSize: 10,
  };
}
