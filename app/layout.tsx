// Importing globals.css is what pulls the Tailwind theme into Next's CSS
// pipeline (compiled, hashed, and linked into the document head). PageRenderer
// owns <html>/<head>, but Next 16 hoists imported stylesheets into the
// rendered head via React's stylesheet precedence, so the link lands beside
// the site's recipe sheet.
import "./globals.css";
import AnalyticsTags from "../components/site/AnalyticsTags";

export const metadata = {
  title: "Shipsite Generated Site",
  description: "Find the BPM and musical key of any song free in your browser — tap tempo, beat counting and Camelot-compatible keys.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      {children}
      <AnalyticsTags />
    </>
  );
}
