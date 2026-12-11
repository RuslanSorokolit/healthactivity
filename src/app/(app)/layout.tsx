import { Suspense } from "react";
import { SideNav, TabBar } from "@/components/nav";
import { SideProfile } from "@/components/side-profile";
import { CelebrationLoader } from "@/components/celebration-loader";
import { ResumeRefresh } from "@/components/app-recovery";
import { BackdropPreview } from "@/components/backdrop-preview";

export default function AppLayout({ children }: LayoutProps<"/">) {
  return (
    <div className="relative flex min-h-dvh">
      <BackdropPreview />
      <SideNav
        footer={
          <Suspense fallback={null}>
            <SideProfile />
          </Suspense>
        }
      />
      <main className="mx-auto w-full min-w-0 max-w-[1240px] flex-1 px-4 pb-[calc(env(safe-area-inset-bottom)+6.5rem)] pt-[calc(env(safe-area-inset-top)+1.25rem)] sm:px-6 lg:px-10 lg:pb-12 lg:pt-9">
        {children}
      </main>
      <TabBar />
      <ResumeRefresh />
      <Suspense fallback={null}>
        <CelebrationLoader />
      </Suspense>
    </div>
  );
}
