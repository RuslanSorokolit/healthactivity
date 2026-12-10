import { Suspense } from "react";
import { SideNav, TabBar } from "@/components/nav";
import { CelebrationLoader } from "@/components/celebration-loader";

export default function AppLayout({ children }: LayoutProps<"/">) {
  return (
    <div className="flex min-h-dvh">
      <SideNav />
      <main className="mx-auto w-full max-w-3xl flex-1 px-4 pb-[calc(env(safe-area-inset-bottom)+6rem)] pt-[calc(env(safe-area-inset-top)+1rem)] sm:px-6 lg:pb-10 lg:pt-8">{children}</main>
      <TabBar />
      <Suspense fallback={null}>
        <CelebrationLoader />
      </Suspense>
    </div>
  );
}
