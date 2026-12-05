import { motion, useScroll, useSpring } from "framer-motion";

/** Powder-blue scroll progress line used only on the online store. */
export function StoreScrollProgress() {
  const { scrollYProgress } = useScroll();
  const scaleX = useSpring(scrollYProgress, {
    stiffness: 140,
    damping: 28,
    restDelta: 0.001,
  });

  return (
    <motion.div
      aria-hidden="true"
      className="fixed left-0 right-0 top-0 z-[70] h-1 origin-left bg-gradient-to-r from-[#c7e4fa] via-[#7fb8e2] to-[#245b82]"
      style={{ scaleX }}
    />
  );
}
