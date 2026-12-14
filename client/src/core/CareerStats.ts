import { HERO_ORDER, HeroId } from '../../../shared/heroes';

export interface CareerStatsData {
  matchesPlayed: number;
  wins: number;
  totalKills: number;
  totalDeaths: number;
  totalShotsHit: number;
  totalHeadshots: number;
  bestKillstreak: number;
  heroKills: Record<HeroId, number>;
  heroMatches: Record<HeroId, number>;
}

const STORAGE_KEY = 'ironyard_career_stats';

function emptyHeroMap(): Record<HeroId, number> {
  return {
    vanguard: 0,
    aegis: 0,
    spectre: 0,
    pulse: 0,
    spark: 0,
    clown: 0
  };
}

function defaultStats(): CareerStatsData {
  return {
    matchesPlayed: 0,
    wins: 0,
    totalKills: 0,
    totalDeaths: 0,
    totalShotsHit: 0,
    totalHeadshots: 0,
    bestKillstreak: 0,
    heroKills: emptyHeroMap(),
    heroMatches: emptyHeroMap()
  };
}

function safeNonNeg(val: unknown): number {
  return typeof val === 'number' && Number.isFinite(val) && val >= 0 ? Math.floor(val) : 0;
}

export function loadCareerStats(): CareerStatsData {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaultStats();
    const p = JSON.parse(raw) as Partial<CareerStatsData>;
    const heroKills = emptyHeroMap();
    const heroMatches = emptyHeroMap();
    for (const h of HERO_ORDER) {
      heroKills[h] = safeNonNeg(p.heroKills?.[h]);
      heroMatches[h] = safeNonNeg(p.heroMatches?.[h]);
    }
    return {
      matchesPlayed: safeNonNeg(p.matchesPlayed),
      wins: safeNonNeg(p.wins),
      totalKills: safeNonNeg(p.totalKills),
      totalDeaths: safeNonNeg(p.totalDeaths),
      totalShotsHit: safeNonNeg(p.totalShotsHit),
      totalHeadshots: safeNonNeg(p.totalHeadshots),
      bestKillstreak: safeNonNeg(p.bestKillstreak),
      heroKills,
      heroMatches
    };
  } catch {
    return defaultStats();
  }
}

export function saveCareerStats(stats: CareerStatsData): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(stats));
  } catch {
    // Ignore storage errors
  }
}

export function getMostPlayedHero(stats: CareerStatsData): HeroId {
  let best: HeroId = 'vanguard';
  let bestScore = -1;
  for (const h of HERO_ORDER) {
    const score = stats.heroMatches[h] * 10 + stats.heroKills[h];
    if (score > bestScore) {
      bestScore = score;
      best = h;
    }
  }
  return best;
}
