import { useEffect, useRef, type RefObject } from 'react';

export default function YearReadingDecor({ scrollRef }: { scrollRef: RefObject<HTMLDivElement | null> }) {
  const decorRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const scene = decorRef.current?.parentElement;
    const scroll = scrollRef.current;
    if (!scene || !scroll) return;

    const updateHeight = () => {
      // AppLayout already offsets the scene by the top safe area.
      const top = scroll.getBoundingClientRect().top - scene.getBoundingClientRect().top;
      const padding = parseFloat(getComputedStyle(scroll).paddingTop);
      scene.style.setProperty('--year-decor-height', `${top + padding}px`);
    };

    updateHeight();
    const observer = new ResizeObserver(updateHeight);
    observer.observe(scene);
    observer.observe(scroll);
    return () => {
      observer.disconnect();
      scene.style.removeProperty('--year-decor-height');
    };
  }, [scrollRef]);

  return (
    <div
      ref={decorRef}
      className="year-2027-decor"
      aria-hidden="true"
      style={{ backgroundImage: `url(${import.meta.env.BASE_URL}images/astro-2027-header-bg.webp)` }}
    />
  );
}
