import { useLayoutEffect, useRef, useState } from 'react';
import { usePrefersReducedMotion } from '@/components/loading/use-delayed-visibility';
import { usePopover } from '@/components/settings/primitives/usePopover';

type Bounds = Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>;

function ringFrames(ring: Bounds, panel: Bounds): Keyframe[] {
  const { width, height } = panel;
  const dx = ring.left - panel.left;
  const dy = ring.top - panel.top;
  const above = dy + ring.height / 2 > height / 2;

  // The edge nearest the ring stays narrow as the opposite edge fans out.
  function geometry(progress: number, pinch: number, release: number, padding = 0): Keyframe {
    const x = dx * (1 - progress);
    const scaleX = progress + ring.width / width * (1 - progress);
    const y = dy * (1 - (above ? progress : release));
    const bottom = height + (dy + ring.height - height) * (1 - (above ? release : progress));
    const anchorX = Math.max(0, Math.min(width, (dx + ring.width / 2 - x) / scaleX));
    const left = -padding;
    const right = width + padding;
    const near = above ? height + padding : -padding;
    const far = above ? -padding : height + padding;
    const mid = (near + far) / 2;
    const neckLeft = left + (anchorX - left) * pinch;
    const neckRight = right + (anchorX - right) * pinch;
    return {
      transform: `translate(${x}px, ${y}px) scale(${scaleX}, ${(bottom - y) / height})`,
      clipPath: `path("M ${left} ${far} H ${right} C ${right} ${mid} ${neckRight} ${mid} ${neckRight} ${near} H ${neckLeft} C ${neckLeft} ${mid} ${left} ${mid} ${left} ${far} Z")`,
    };
  }
  return [
    { offset: 0, ...geometry(0, 0, 0), borderRadius: '50%', opacity: 0.45, '--context-report-ink': 0, pointerEvents: 'none' },
    { offset: 0.38, ...geometry(0.49, 0.87, 0.1), borderRadius: '24px', opacity: 1, '--context-report-ink': 0, pointerEvents: 'none' },
    { offset: 0.72, ...geometry(0.94, 0.34, 0.55), borderRadius: '16px', opacity: 1, '--context-report-ink': 0.22, pointerEvents: 'auto' },
    { offset: 1, ...geometry(1, 0, 1, 40), borderRadius: '16px', opacity: 1, '--context-report-ink': 1, pointerEvents: 'auto' },
  ];
}

export function useContextRingPopover() {
  const { open: mounted, setOpen: setMounted, triggerRef, layerRef, style, placement } =
    usePopover<HTMLButtonElement>({ gap: 8, align: 'right', fitViewport: true, preferredSide: 'top' });
  const [closing, setClosing] = useState(false);
  const player = useRef<Animation | null>(null);
  const reduced = usePrefersReducedMotion();

  useLayoutEffect(() => () => {
    if (player.current) {
      player.current.onfinish = null;
      player.current.cancel();
      player.current = null;
    }
  }, [mounted]);

  useLayoutEffect(() => {
    if (reduced && player.current) { player.current.finish(); return; }
    const panel = layerRef.current;
    const ring = triggerRef.current?.querySelector('svg')?.getBoundingClientRect();
    if (!mounted || !panel?.animate || !ring?.width || !panel.offsetWidth || !panel.offsetHeight
      || style.visibility !== 'visible' || typeof style.left !== 'number' || typeof style.top !== 'number') return;
    // Fixed layout coordinates remain valid while the panel itself is transformed.
    const frames = ringFrames(ring, { left: style.left, top: style.top, width: panel.offsetWidth, height: panel.offsetHeight });
    if (player.current) {
      (player.current.effect as KeyframeEffect).setKeyframes(frames);
      return;
    }
    const animation = panel.animate(frames, { duration: 320, easing: 'cubic-bezier(.32, 0, .24, 1)', fill: 'backwards' });
    animation.id = 'context-ring-morph';
    animation.onfinish = () => {
      if (animation.playbackRate < 0 && animation.playState === 'finished') setMounted(false);
    };
    player.current = animation;
    if (reduced) animation.finish();
  }, [mounted, style, reduced, triggerRef, layerRef, setMounted]);

  function setOpen(next: boolean) {
    setClosing(!next);
    const animation = player.current;
    if (next) {
      setMounted(true);
      if (animation && animation.playbackRate < 0) {
        animation.playbackRate = 1;
        animation.play();
      }
    } else if (animation && !reduced && Number(animation.currentTime) > 0) {
      animation.playbackRate = -1.25;
      animation.play();
    } else {
      setMounted(false);
    }
  }

  return { mounted, open: mounted && !closing, setOpen, triggerRef, layerRef, style, placement };
}
