import type { Metadata } from "next";
import { Figtree } from "next/font/google";
import "./globals.css";
import { WalletProvider } from "@/components/providers/WalletProvider";
import { ToastRoot } from "@/components/ui/toast";
import { TooltipProvider } from "@/components/ui/tooltip";

const body = Figtree({ subsets: ["latin"], weight: ["400", "500", "600"], variable: "--font-body", display: "swap" });

export const metadata: Metadata = {
  title: "Pulse: short-term cover for your crypto",
  description: "Pick a risk, see your price, and get paid if it happens. Cover that lasts two to three days.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={body.variable}>
      <body>
        <WalletProvider>
          <TooltipProvider delayDuration={200}>
            <ToastRoot>{children}</ToastRoot>
          </TooltipProvider>
        </WalletProvider>
      </body>
    </html>
  );
}
