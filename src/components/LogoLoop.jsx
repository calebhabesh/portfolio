'use client';

import { useCallback, useEffect, useMemo, useRef, useState, memo } from 'react';
import './LogoLoop.css';

const ANIMATION_CONFIG = { SMOOTH_TAU: 0.25, MIN_COPIES: 2, COPY_HEADROOM: 2, SPARE_LAPS: 1000 };

const toCssLength = value => (typeof value === 'number' ? `${value}px` : (value ?? undefined));

const useResizeObserver = (callback, elements, dependencies) => {
  useEffect(() => {
    if (!window.ResizeObserver) {
      const handleResize = () => callback();
      window.addEventListener('resize', handleResize);
      callback();
      return () => window.removeEventListener('resize', handleResize);
    }
    const observers = elements.map(ref => {
      if (!ref.current) return null;
      const observer = new ResizeObserver(callback);
      observer.observe(ref.current);
      return observer;
    });
    callback();
    return () => {
      observers.forEach(observer => observer?.disconnect());
    };
  }, [callback, elements, dependencies]);
};

const useImageLoader = (seqRef, onLoad, dependencies) => {
  useEffect(() => {
    const images = seqRef.current?.querySelectorAll('img') ?? [];
    if (images.length === 0) {
      onLoad();
      return;
    }
    let remainingImages = images.length;
    const handleImageLoad = () => {
      remainingImages -= 1;
      if (remainingImages === 0) onLoad();
    };
    images.forEach(img => {
      const htmlImg = img;
      if (htmlImg.complete) {
        handleImageLoad();
      } else {
        htmlImg.addEventListener('load', handleImageLoad, { once: true });
        htmlImg.addEventListener('error', handleImageLoad, { once: true });
      }
    });
    return () => {
      images.forEach(img => {
        img.removeEventListener('load', handleImageLoad);
        img.removeEventListener('error', handleImageLoad);
      });
    };
  }, [onLoad, seqRef, dependencies]);
};

// The compositor moves the track, so scrolling logos need no work from the page
// on each frame. One second of animation covers one pixel, which makes the
// playback rate the speed in pixels per second.
const useAnimationLoop = (trackRef, targetVelocity, seqWidth, seqHeight, isHovered, hoverSpeed, isVertical, dragRef) => {
  const animationRef = useRef(null);
  const offsetRef = useRef(0);
  const velocityRef = useRef(0);
  const rampRef = useRef(null);
  const seqSize = isVertical ? seqHeight : seqWidth;
  const target = isHovered && hoverSpeed !== undefined ? hoverSpeed : targetVelocity;
  const targetRef = useRef(target);
  targetRef.current = target;

  const readOffset = useCallback(() => {
    const animation = animationRef.current;
    if (animation && seqSize > 0) offsetRef.current = (Number(animation.currentTime) / 1000) % seqSize;
    return offsetRef.current;
  }, [seqSize]);

  const setVelocity = useCallback(velocity => {
    velocityRef.current = velocity;
    const animation = animationRef.current;
    if (!animation) return;
    if (velocity === 0) {
      animation.pause();
      return;
    }
    animation.playbackRate = velocity;
    if (animation.playState !== 'running') animation.play();
  }, []);

  // Ease toward the target speed, then leave the compositor to it.
  const ramp = useCallback(() => {
    cancelAnimationFrame(rampRef.current);
    let previous = null;
    const step = timestamp => {
      const goal = targetRef.current;
      if (dragRef.current || !animationRef.current) return;
      const deltaTime = previous === null ? 0 : Math.max(0, timestamp - previous) / 1000;
      previous = timestamp;
      const velocity = velocityRef.current
        + (goal - velocityRef.current) * (1 - Math.exp(-deltaTime / ANIMATION_CONFIG.SMOOTH_TAU));
      const settled = Math.abs(goal - velocity) < 0.1;
      setVelocity(settled ? goal : velocity);
      if (!settled) rampRef.current = requestAnimationFrame(step);
    };
    rampRef.current = requestAnimationFrame(step);
  }, [dragRef, setVelocity]);

  useEffect(() => {
    const track = trackRef.current;
    if (!track || !(seqSize > 0)) return;
    const end = isVertical ? `translate3d(0, ${-seqSize}px, 0)` : `translate3d(${-seqSize}px, 0, 0)`;
    const duration = seqSize * 1000;
    const animation = track.animate(
      [{ transform: 'translate3d(0, 0, 0)' }, { transform: end }],
      { duration, iterations: Infinity }
    );
    animation.pause();
    // Start many laps in, leaving room for loops that run backwards.
    animation.currentTime = duration * ANIMATION_CONFIG.SPARE_LAPS + (offsetRef.current % seqSize) * 1000;
    animationRef.current = animation;
    if (velocityRef.current !== 0) setVelocity(velocityRef.current);
    return () => {
      readOffset();
      animationRef.current = null;
      animation.cancel();
    };
  }, [seqSize, isVertical, trackRef, readOffset, setVelocity]);

  useEffect(() => {
    // A paused or offscreen loop stops at once and accelerates again later.
    if (targetVelocity === 0) setVelocity(0);
    else ramp();
    return () => cancelAnimationFrame(rampRef.current);
  }, [target, targetVelocity, seqSize, ramp, setVelocity]);

  const shiftBy = useCallback(delta => {
    const animation = animationRef.current;
    if (!animation || !(seqSize > 0)) return;
    const offset = ((readOffset() - delta) % seqSize + seqSize) % seqSize;
    setVelocity(0);
    animation.currentTime = (seqSize * ANIMATION_CONFIG.SPARE_LAPS + offset) * 1000;
    offsetRef.current = offset;
    if (!dragRef.current && targetRef.current !== 0) ramp();
  }, [seqSize, dragRef, ramp, readOffset, setVelocity]);

  const hold = useCallback(() => setVelocity(0), [setVelocity]);
  const release = useCallback(() => { if (targetRef.current !== 0) ramp(); }, [ramp]);

  return { shiftBy, hold, release };
};

export const LogoLoop = memo(
  ({
    logos,
    speed = 120,
    direction = 'left',
    width = '100%',
    logoHeight = 28,
    gap = 32,
    pauseOnHover,
    hoverSpeed,
    fadeOut = false,
    fadeOutColor,
    scaleOnHover = false,
    draggable = false,
    renderItem,
    ariaLabel = 'Partner logos',
    className,
    style
  }) => {
    const containerRef = useRef(null);
    const trackRef = useRef(null);
    const seqRef = useRef(null);
    const dragRef = useRef(null);
    const [isDragging, setIsDragging] = useState(false);

    const [seqWidth, setSeqWidth] = useState(0);
    const [seqHeight, setSeqHeight] = useState(0);
    const [copyCount, setCopyCount] = useState(ANIMATION_CONFIG.MIN_COPIES);
    const [isHovered, setIsHovered] = useState(false);

    const effectiveHoverSpeed = useMemo(() => {
      if (hoverSpeed !== undefined) return hoverSpeed;
      if (pauseOnHover === true) return 0;
      if (pauseOnHover === false) return undefined;
      return 0;
    }, [hoverSpeed, pauseOnHover]);

    const isVertical = direction === 'up' || direction === 'down';

    const targetVelocity = useMemo(() => {
      const magnitude = Math.abs(speed);
      let directionMultiplier;
      if (isVertical) {
        directionMultiplier = direction === 'up' ? 1 : -1;
      } else {
        directionMultiplier = direction === 'left' ? 1 : -1;
      }
      const speedMultiplier = speed < 0 ? -1 : 1;
      return magnitude * directionMultiplier * speedMultiplier;
    }, [speed, direction, isVertical]);

    const updateDimensions = useCallback(() => {
      const containerWidth = containerRef.current?.clientWidth ?? 0;
      const sequenceRect = seqRef.current?.getBoundingClientRect?.();
      const sequenceWidth = sequenceRect?.width ?? 0;
      const sequenceHeight = sequenceRect?.height ?? 0;
      if (isVertical) {
        const parentHeight = containerRef.current?.parentElement?.clientHeight ?? 0;
        if (containerRef.current && parentHeight > 0) {
          const targetHeight = Math.ceil(parentHeight);
          if (containerRef.current.style.height !== `${targetHeight}px`)
            containerRef.current.style.height = `${targetHeight}px`;
        }
        if (sequenceHeight > 0) {
          setSeqHeight(Math.ceil(sequenceHeight));
          const viewport = containerRef.current?.clientHeight ?? parentHeight ?? sequenceHeight;
          const copiesNeeded = Math.ceil(viewport / sequenceHeight) + ANIMATION_CONFIG.COPY_HEADROOM;
          setCopyCount(Math.max(ANIMATION_CONFIG.MIN_COPIES, copiesNeeded));
        }
      } else if (sequenceWidth > 0) {
        setSeqWidth(Math.ceil(sequenceWidth));
        const copiesNeeded = Math.ceil(containerWidth / sequenceWidth) + ANIMATION_CONFIG.COPY_HEADROOM;
        setCopyCount(Math.max(ANIMATION_CONFIG.MIN_COPIES, copiesNeeded));
      }
    }, [isVertical]);

    useResizeObserver(updateDimensions, [containerRef, seqRef], [logos, gap, logoHeight, isVertical]);

    useImageLoader(seqRef, updateDimensions, [logos, gap, logoHeight, isVertical]);

    const { shiftBy, hold, release } = useAnimationLoop(trackRef, targetVelocity, seqWidth, seqHeight, isHovered, effectiveHoverSpeed, isVertical, dragRef);

    const handlePointerDown = event => {
      if (!draggable || !event.isPrimary || event.button !== 0) return;
      dragRef.current = {
        pointerId: event.pointerId,
        position: isVertical ? event.clientY : event.clientX
      };
      event.currentTarget.setPointerCapture(event.pointerId);
      hold();
      setIsDragging(true);
    };
    const handlePointerMove = event => {
      const drag = dragRef.current;
      if (!drag || drag.pointerId !== event.pointerId) return;
      const position = isVertical ? event.clientY : event.clientX;
      shiftBy(position - drag.position);
      drag.position = position;
    };
    const finishDrag = event => {
      if (dragRef.current?.pointerId !== event.pointerId) return;
      dragRef.current = null;
      setIsDragging(false);
      release();
      if (event.currentTarget.hasPointerCapture(event.pointerId))
        event.currentTarget.releasePointerCapture(event.pointerId);
    };
    const handleKeyDown = event => {
      if (!draggable || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
      event.preventDefault();
      shiftBy(event.key === 'ArrowLeft' ? -40 : 40);
    };

    const cssVariables = useMemo(
      () => ({
        '--logoloop-gap': `${gap}px`,
        '--logoloop-logoHeight': `${logoHeight}px`,
        ...(fadeOutColor && { '--logoloop-fadeColor': fadeOutColor })
      }),
      [gap, logoHeight, fadeOutColor]
    );

    const rootClassName = useMemo(
      () =>
        [
          'logoloop',
          isVertical ? 'logoloop--vertical' : 'logoloop--horizontal',
          fadeOut && 'logoloop--fade',
          scaleOnHover && 'logoloop--scale-hover',
          className
        ]
          .filter(Boolean)
          .join(' '),
      [isVertical, fadeOut, scaleOnHover, className]
    );

    const handleMouseEnter = useCallback(() => {
      if (effectiveHoverSpeed !== undefined) setIsHovered(true);
    }, [effectiveHoverSpeed]);
    const handleMouseLeave = useCallback(() => {
      if (effectiveHoverSpeed !== undefined) setIsHovered(false);
    }, [effectiveHoverSpeed]);

    const renderLogoItem = useCallback(
      (item, key) => {
        if (renderItem) {
          return (
            <li className="logoloop__item" key={key} role="listitem">
              {renderItem(item, key)}
            </li>
          );
        }
        const isNodeItem = 'node' in item;
        const content = isNodeItem ? (
          <span className="logoloop__node" aria-hidden={!!item.href && !item.ariaLabel}>
            {item.node}
          </span>
        ) : (
          <img
            src={item.src}
            srcSet={item.srcSet}
            sizes={item.sizes}
            width={item.width}
            height={item.height}
            alt={item.alt ?? ''}
            title={item.title}
            loading="eager"
            decoding="async"
            draggable={false}
          />
        );
        const itemAriaLabel = isNodeItem ? (item.ariaLabel ?? item.title) : (item.alt ?? item.title);
        const itemContent = item.href ? (
          <a
            className="logoloop__link"
            href={item.href}
            aria-label={itemAriaLabel || 'logo link'}
            target="_blank"
            rel="noreferrer noopener"
          >
            {content}
          </a>
        ) : (
          content
        );
        return (
          <li className="logoloop__item" key={key} role="listitem">
            {itemContent}
          </li>
        );
      },
      [renderItem]
    );

    const logoLists = useMemo(
      () =>
        Array.from({ length: copyCount }, (_, copyIndex) => (
          <ul
            className="logoloop__list"
            key={`copy-${copyIndex}`}
            role="list"
            aria-hidden={copyIndex > 0}
            ref={copyIndex === 0 ? seqRef : undefined}
          >
            {logos.map((item, itemIndex) => renderLogoItem(item, `${copyIndex}-${itemIndex}`))}
          </ul>
        )),
      [copyCount, logos, renderLogoItem]
    );

    const containerStyle = useMemo(
      () => ({
        width: isVertical
          ? toCssLength(width) === '100%'
            ? undefined
            : toCssLength(width)
          : (toCssLength(width) ?? '100%'),
        ...cssVariables,
        ...style
      }),
      [width, cssVariables, style, isVertical]
    );

    return (
      <div
        ref={containerRef} className={rootClassName} style={containerStyle}
        role="region" aria-label={ariaLabel} tabIndex={draggable ? 0 : undefined}
        data-dragging={isDragging || undefined}
        onPointerDown={handlePointerDown} onPointerMove={handlePointerMove}
        onPointerUp={finishDrag} onPointerCancel={finishDrag}
        onLostPointerCapture={finishDrag} onKeyDown={handleKeyDown}
      >
        <div className="logoloop__track" ref={trackRef} onMouseEnter={handleMouseEnter} onMouseLeave={handleMouseLeave}>
          {logoLists}
        </div>
      </div>
    );
  }
);

LogoLoop.displayName = 'LogoLoop';

export default LogoLoop;
