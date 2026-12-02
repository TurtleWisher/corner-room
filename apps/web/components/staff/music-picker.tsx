"use client";

/*
 * Pick a song or release for Music audience (owner, 2026-11-29, D-AUDIENCE-01): type part of a
 * title or an act, then arrow keys and Enter, or click. Covers beside each so the right one is
 * easy to spot. The lists are the public catalog (released music).
 */

import { useId, useMemo, useRef, useState } from "react";
import { Search } from "lucide-react";

import { coverUrl } from "@/lib/cover-view";
import { searchPicks, type PickItem } from "@/lib/music-audience-view";

export function MusicPicker({
  items,
  loading = false,
  current,
  onPick,
}: {
  items: PickItem[];
  loading?: boolean;
  current?: PickItem | null;
  onPick: (item: PickItem) => void;
}) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const list = useId();
  const input = useRef<HTMLInputElement>(null);
  const hits = useMemo(() => searchPicks(items, q), [items, q]);

  const choose = (it: PickItem) => {
    onPick(it);
    setQ("");
    setOpen(false);
    input.current?.blur();
  };

  return (
    <section className="cx-glass cr-cut cx-pad au-pick" aria-label="Choose the music" data-spot>
      <label className="cx-search cr-cut">
        <Search aria-hidden="true" />
        <span className="sr-only">Find a song or release</span>
        <input
          ref={input}
          type="search"
          role="combobox"
          aria-expanded={open}
          aria-controls={list}
          aria-autocomplete="list"
          aria-activedescendant={open && hits[active] ? `${list}-${active}` : undefined}
          value={q}
          placeholder={loading ? "Loading songs and releases…" : current ? `Now: ${current.title}. Type to pick another song or release` : "Find a song or release, e.g. Chaya Pore"}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 120)}
          onChange={(e) => {
            setQ(e.target.value);
            setActive(0);
            setOpen(true);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setActive((a) => Math.min(a + 1, hits.length - 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setActive((a) => Math.max(a - 1, 0));
            } else if (e.key === "Enter" && hits[active]) {
              e.preventDefault();
              choose(hits[active]);
            } else if (e.key === "Escape") {
              setOpen(false);
            }
          }}
        />
      </label>
      {open && hits.length ? (
        <ul id={list} role="listbox" className="au-results" aria-label="Songs and releases">
          {hits.map((it, i) => {
            const cover = it.kind === "release" ? coverUrl({ release: it.id }) : coverUrl({ track: it.id });
            return (
              <li key={`${it.kind}:${it.id}`}>
                <button
                  id={`${list}-${i}`}
                  type="button"
                  role="option"
                  aria-selected={i === active}
                  className="au-result"
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseEnter={() => setActive(i)}
                  onClick={() => choose(it)}
                >
                  <span className="au-thumb cr-cut" aria-hidden="true">
                    {/* eslint-disable-next-line @next/next/no-img-element -- public cover addresses from the API */}
                    {cover ? <img src={cover} alt="" loading="lazy" onError={(e) => (e.currentTarget.style.visibility = "hidden")} /> : null}
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-semibold">{it.title}</span>
                    <span className="block truncate text-xs text-fg-muted">
                      {it.kind === "release" ? "Release" : "Song"}
                      {it.act ? ` · ${it.act}` : ""}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
    </section>
  );
}
