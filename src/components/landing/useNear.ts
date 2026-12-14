"use client";

import { useRef } from "react";
import { useInView } from "framer-motion";

/** True once the element comes within `margin` of the viewport — used to mount WebGL lazily. */
export function useNear<T extends HTMLElement>(margin = 600) {
  const ref = useRef<T>(null);
  const m = `${margin}px 0px ${margin}px 0px` as `${number}px ${number}px ${number}px ${number}px`;
  const near = useInView(ref, { once: true, margin: m });
  return [ref, near] as const;
}
