/** 츄르 탭 전용 아이콘: 고양이 발바닥(발가락 4 + 발볼록살) + 작은 츄르 스틱 반짝임. 채움형이라 lucide 선 아이콘과 구분된다. */
export function ChurIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden focusable="false">
      <ellipse cx="5.2" cy="11.2" rx="2.1" ry="2.8" transform="rotate(-18 5.2 11.2)" />
      <ellipse cx="9.3" cy="6.4" rx="2.2" ry="3" transform="rotate(-6 9.3 6.4)" />
      <ellipse cx="14.7" cy="6.4" rx="2.2" ry="3" transform="rotate(6 14.7 6.4)" />
      <ellipse cx="18.8" cy="11.2" rx="2.1" ry="2.8" transform="rotate(18 18.8 11.2)" />
      <path d="M12 11.2c-2.9 0-6 3.1-6 5.9 0 2 1.5 3 3.3 3 1 0 1.8-.4 2.7-.4s1.7.4 2.7.4c1.8 0 3.3-1 3.3-3 0-2.8-3.1-5.9-6-5.9z" />
    </svg>
  );
}
