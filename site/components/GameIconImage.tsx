"use client";

import { createContext, useCallback, useContext, useEffect, useState, type ComponentPropsWithoutRef, type CSSProperties } from "react";
import { compactIcon, smallPortrait } from "@/domain/small-portrait.mjs";

type Tile = { image: string; x: number; y: number; columns: number; rows: number };
export const EditorArtContext = createContext<ReadonlyMap<string, Tile> | null>(null);

const sheetStatus = new Map<string, Promise<boolean>>();

function loadSheet(source: string) {
  let result = sheetStatus.get(source);
  if (!result) {
    result = new Promise<boolean>(resolve => {
      const image = new Image();
      image.onload = () => resolve(true);
      image.onerror = () => resolve(false);
      image.src = source;
    });
    sheetStatus.set(source, result);
  }
  return result;
}

function imageLength(size: string | number | undefined) {
  return typeof size === "number" ? size + "px" : size;
}

// Native loading="lazy" may fetch an entire nested scroll list. Observe only
// the rows beyond the initial screen, sharing one observer across the page.
const waiting = new WeakMap<Element, () => void>();
let observer: IntersectionObserver | undefined;
const preloadMargin = { rootMargin: "240px 0px", scrollMargin: "160px 0px" };

export function GameIconImage({ compact, defer, ...props }: ComponentPropsWithoutRef<"img"> & {
  compact?: boolean;
  defer?: boolean;
}) {
  const tiles = useContext(EditorArtContext);
  const tile = typeof props.src === "string" ? tiles?.get(props.src) : undefined;
  const source = tile?.image;
  const [failedSource, setFailedSource] = useState<string>();
  const [near, setNear] = useState(false);
  const observe = useCallback((node: HTMLImageElement | null) => {
    if (!node) return;
    if (typeof IntersectionObserver === "undefined") {
      setNear(true);
      return;
    }
    observer ??= new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (entry.isIntersecting) waiting.get(entry.target)?.();
      }
    }, preloadMargin);
    waiting.set(node, () => setNear(true));
    observer.observe(node);
    return () => {
      observer?.unobserve(node);
      waiting.delete(node);
    };
  }, []);

  useEffect(() => {
    if (!source) return;
    let current = true;
    loadSheet(source).then(loaded => {
      if (!loaded && current) setFailedSource(source);
    });
    return () => { current = false; };
  }, [source]);

  if (!tile || failedSource === source) {
    if (defer && !tiles && !near) return <img {...props} src={undefined} ref={observe} />;
    const src = !tiles && typeof props.src === "string" ? smallPortrait(props.src) : props.src;
    if (compact && !tiles && typeof src === "string") {
      const thumb = compactIcon(src);
      if (thumb !== src && failedSource !== thumb) {
        // A prerendered image may have failed before React attached onError.
        return <img {...props} src={thumb} onError={() => setFailedSource(thumb)}
          ref={image => {
            if (image?.complete && !image.naturalWidth) setFailedSource(thumb);
          }} />;
      }
    }
    return <img {...props} src={src} />;
  }

  const style = {
    "--editor-icon-width": imageLength(props.width),
    "--editor-icon-height": imageLength(props.height),
    backgroundImage: "url(" + tile.image + ")",
    backgroundSize: tile.columns * 100 + "% " + tile.rows * 100 + "%",
    backgroundPosition: (tile.columns > 1 ? 100 * tile.x / (tile.columns - 1) : 0) + "% " +
      (tile.rows > 1 ? 100 * tile.y / (tile.rows - 1) : 0) + "%",
    ...props.style,
  } as CSSProperties;
  return <span aria-hidden="true" className={"editor-icon-art " + (props.className ?? "")} style={style} />;
}
