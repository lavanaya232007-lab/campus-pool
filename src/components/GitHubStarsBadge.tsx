import { useEffect, useMemo, useState } from 'react';
import { Star } from 'lucide-react';

const REPO_SLUG_REGEX = /^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/;
const CACHE_TTL_MS = 10 * 60 * 1000;

function normalizeRepoSlug(raw: string | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw
    .trim()
    .replace(/^https?:\/\/github\.com\//i, '')
    .replace(/\.git$/i, '')
    .replace(/\/+$/, '');
  return REPO_SLUG_REGEX.test(cleaned) ? cleaned : null;
}

function formatStarCount(count: number): string {
  if (count >= 1000) {
    return `${(count / 1000).toFixed(1).replace(/\.0$/, '')}k`;
  }
  return String(count);
}

export function GitHubStarsBadge() {
  const configuredRepo = useMemo(
    () => normalizeRepoSlug(import.meta.env.VITE_GITHUB_REPO as string | undefined),
    []
  );

  const [repo, setRepo] = useState<string | null>(configuredRepo);
  const [stars, setStars] = useState<number | null>(null);

  useEffect(() => {
    let active = true;
    const cacheKey = `campuspool_gh_stars:${configuredRepo ?? 'default'}`;

    try {
      const rawCached = window.sessionStorage.getItem(cacheKey);
      if (rawCached) {
        const parsed = JSON.parse(rawCached) as {
          repo?: string | null;
          stars?: number | null;
          cachedAt?: number;
        };
        if (parsed.cachedAt && Date.now() - parsed.cachedAt < CACHE_TTL_MS) {
          if (parsed.repo) setRepo(parsed.repo);
          if (typeof parsed.stars === 'number') setStars(parsed.stars);
          return;
        }
      }
    } catch {
      // Ignore storage failures
    }

    const loadStars = async () => {
      try {
        const query = configuredRepo ? `?repo=${encodeURIComponent(configuredRepo)}` : '';
        const res = await fetch(`/api/github-stars${query}`);
        const contentType = res.headers.get('content-type') || '';
        if (res.ok && contentType.includes('application/json')) {
          const payload = (await res.json()) as {
            ok?: boolean;
            repo?: string | null;
            stars?: number | null;
          };
          if (!active) return;
          if (payload.repo) setRepo(payload.repo);
          if (typeof payload.stars === 'number') {
            setStars(payload.stars);
            try {
              window.sessionStorage.setItem(
                cacheKey,
                JSON.stringify({ repo: payload.repo, stars: payload.stars, cachedAt: Date.now() })
              );
            } catch {
              // Ignore storage failures
            }
            return;
          }
        }
      } catch {
        // Fall through to direct GitHub REST fetch for static builds
      }

      if (!configuredRepo || !active) return;

      try {
        const ghRes = await fetch(`https://api.github.com/repos/${configuredRepo}`, {
          headers: { Accept: 'application/vnd.github+json' },
        });
        if (!ghRes.ok || !active) return;
        const data = (await ghRes.json()) as { stargazers_count?: unknown };
        if (typeof data.stargazers_count === 'number' && active) {
          setStars(data.stargazers_count);
          try {
            window.sessionStorage.setItem(
              cacheKey,
              JSON.stringify({
                repo: configuredRepo,
                stars: data.stargazers_count,
                cachedAt: Date.now(),
              })
            );
          } catch {
            // Ignore storage failures
          }
        }
      } catch {
        // Leave stars as null if offline or rate-limited
      }
    };

    void loadStars();
    return () => {
      active = false;
    };
  }, [configuredRepo]);

  const href = repo ? `https://github.com/${repo}` : 'https://github.com';
  const title = repo
    ? stars !== null
      ? `${repo} · ${stars} stars on GitHub`
      : `View ${repo} on GitHub`
    : 'Set VITE_GITHUB_REPO=owner/repo to display live GitHub stars';

  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      title={title}
      aria-label={title}
      className="gold-btn inline-flex items-center gap-1.5 border border-[rgba(20,20,19,0.16)] bg-white/90 px-2.5 py-2 text-xs font-semibold text-[#141413] hover:border-[#141413] whitespace-nowrap shrink-0"
    >
      <svg
        viewBox="0 0 24 24"
        aria-hidden="true"
        className="h-3.5 w-3.5 fill-current text-[#141413] shrink-0"
      >
        <path d="M12 1.27a11 11 0 0 0-3.48 21.46c.55.1.73-.24.73-.53v-1.85c-3.03.66-3.67-1.45-3.67-1.45-.5-1.26-1.21-1.6-1.21-1.6-.99-.68.07-.67.07-.67 1.09.08 1.67 1.12 1.67 1.12.97 1.66 2.54 1.18 3.16.9.1-.7.38-1.18.69-1.45-2.42-.27-4.96-1.21-4.96-5.38 0-1.19.42-2.16 1.12-2.92-.11-.28-.49-1.39.11-2.89 0 0 .92-.29 3 1.12a10.4 10.4 0 0 1 5.46 0c2.08-1.41 3-1.12 3-1.12.6 1.5.22 2.61.11 2.89.7.76 1.12 1.73 1.12 2.92 0 4.18-2.55 5.1-4.98 5.37.39.34.74 1.01.74 2.03v3.01c0 .29.19.64.74.53A11 11 0 0 0 12 1.27Z" />
      </svg>
      <span className="inline-flex items-center gap-0.5 border-l border-[rgba(20,20,19,0.14)] pl-1.5 font-mono text-[11px] font-semibold text-[#57534E] tabular-nums">
        <Star className="h-3 w-3 fill-amber-400 text-amber-500 shrink-0" aria-hidden="true" />
        <span>{stars !== null ? formatStarCount(stars) : '—'}</span>
      </span>
    </a>
  );
}
