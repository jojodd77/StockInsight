import { useEffect, useRef, useState } from 'react';
import { money } from '../api';

export function AnimatedNumber({
  value,
  prefix = '',
  resetKey,
}: {
  value: number;
  prefix?: string;
  resetKey?: string;
}) {
  const [display, setDisplay] = useState(value);
  const prevRef = useRef(value);
  const keyRef = useRef(resetKey);

  useEffect(() => {
    // Switching to a different stock: snap immediately with ZERO cross-stock interpolation!
    if (resetKey !== keyRef.current) {
      keyRef.current = resetKey;
      prevRef.current = value;
      setDisplay(value);
      return;
    }

    const from = prevRef.current;
    const to = value;
    prevRef.current = value;
    if (Math.abs(to - from) < 0.001) {
      setDisplay(to);
      return;
    }
    let raf = 0;
    const duration = 420;
    const start = performance.now();
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / duration);
      // Cubic ease-out for Apple-like spring deceleration
      const eased = 1 - Math.pow(1 - t, 3);
      setDisplay(from + (to - from) * eased);
      if (t < 1) {
        raf = requestAnimationFrame(tick);
      } else {
        setDisplay(to);
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value, resetKey]);

  return (
    <span className="tabular">
      {prefix}
      {money(display)}
    </span>
  );
}
