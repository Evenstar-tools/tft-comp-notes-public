import "./trait-navigation.css";

const pages = { "/traits": "羁绊速查", "/traits/medley": "合奏组合", "/combos": "史密奇解锁" };

export function TraitNavigation({ current }: { current: keyof typeof pages }) {
  return <nav className="trait-navigation" aria-label="羁绊工具">
    {Object.entries(pages).map(([path, name]) => path === current
      ? <h1 key={path} aria-current="page">{name}</h1>
      : <a key={path} href={path}>{name}</a>)}
  </nav>;
}
