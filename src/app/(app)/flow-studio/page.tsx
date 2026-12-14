"use client";

import { Suspense } from "react";
import { FlowStudio } from "@/components/flow/FlowStudio";

export default function FlowStudioPage() {
  return (
    <Suspense fallback={null}>
      <FlowStudio />
    </Suspense>
  );
}
