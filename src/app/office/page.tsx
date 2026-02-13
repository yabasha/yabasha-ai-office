import { JetBrains_Mono } from "next/font/google";
import OfficeClient from "./office-client";

const jetBrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-jetbrains-mono",
});

export default function OfficePage() {
  return (
    <main
      className={`${jetBrainsMono.variable} min-h-screen bg-[#060d1f] p-6 text-[#d8e4ff]`}
      style={{ fontFamily: jetBrainsMono.style.fontFamily }}
    >
      <div className="mx-auto flex w-fit flex-col gap-4">
        <h1 className="text-center text-lg font-semibold tracking-wide">Yabasha AI Company</h1>
        <OfficeClient fontFamily={jetBrainsMono.style.fontFamily} />
      </div>
    </main>
  );
}
