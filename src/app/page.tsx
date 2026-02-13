import Link from "next/link";

export default function Home() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-[#030915] p-6 text-[#d8e4ff]">
      <section className="w-full max-w-xl rounded-xl border border-[#1f3359] bg-[#08142a] p-8 shadow-[0_12px_45px_rgba(0,0,0,0.45)]">
        <h1 className="text-2xl font-semibold">Yabasha AI Company</h1>
        <p className="mt-3 text-sm text-[#9eb0d6]">
          Open the pixel-art office board to monitor team activity and movement.
        </p>
        <Link
          href="/office"
          className="mt-6 inline-flex rounded-md bg-[#2f6ef4] px-4 py-2 text-sm font-semibold text-white transition hover:bg-[#4f87ff]"
        >
          Open Office View
        </Link>
      </section>
    </main>
  );
}
