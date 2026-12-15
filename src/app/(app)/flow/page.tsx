"use client";

import { useEffect, useState } from "react";
import { Skeleton } from "@/components/ui";
import { useSession } from "@/components/session/Session";
import { Welcome } from "@/components/feeos/Welcome";
import { FlowForm } from "@/components/feeos/FlowForm";
import { FlowStudio } from "@/components/studio/Studio";

function useIsMobile() {
  const [mobile, setMobile] = useState<boolean | null>(null);
  useEffect(() => {
    const q = window.matchMedia("(max-width: 767px)");
    const f = () => setMobile(q.matches);
    f();
    q.addEventListener("change", f);
    return () => q.removeEventListener("change", f);
  }, []);
  return mobile;
}

export default function FlowPage() {
  const { session, loading, flowLoading } = useSession();
  const mobile = useIsMobile();
  if (loading || mobile === null) return <div className="p-8"><Skeleton className="h-64 w-full" /></div>;
  if (!session) return <div className="px-4 md:px-8 py-7 max-w-[1240px] mx-auto"><Welcome /></div>;
  if (flowLoading) return <div className="p-8"><Skeleton className="h-64 w-full" /></div>;
  return mobile ? <div className="px-4 py-7"><FlowForm /></div> : <FlowStudio />;
}
