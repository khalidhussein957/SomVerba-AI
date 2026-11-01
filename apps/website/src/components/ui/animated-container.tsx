"use client";

import { motion, type MotionProps } from "motion/react";
import type { ComponentProps, ReactNode } from "react";

type AnimatedContainerProps = {
  delay?: number;
  className?: ComponentProps<typeof motion.div>["className"];
  children: ReactNode;
  /** Fade in on mount rather than on scroll. Default false. */
  onMount?: boolean;
} & Pick<MotionProps, "initial" | "animate" | "whileInView" | "transition">;

/**
 * Fades content in with a subtle blur + translate, once, when scrolled into
 * view. Always renders as `motion.div` (no SSR/client branch) so hydration
 * stays stable. Motion respects `prefers-reduced-motion` at the framework
 * level via `<MotionConfig reducedMotion="user">` in the root layout.
 */
export function AnimatedContainer({
  className,
  delay = 0.1,
  children,
  onMount = false,
}: AnimatedContainerProps) {
  const animation = {
    initial: { filter: "blur(4px)", translateY: 12, opacity: 0 },
    ...(onMount
      ? { animate: { filter: "blur(0px)", translateY: 0, opacity: 1 } }
      : {
          whileInView: { filter: "blur(0px)", translateY: 0, opacity: 1 },
          viewport: { once: true, margin: "-80px" },
        }),
    transition: { delay, duration: 0.7, ease: [0.22, 1, 0.36, 1] as const },
  };

  return (
    <motion.div className={className} {...animation}>
      {children}
    </motion.div>
  );
}
