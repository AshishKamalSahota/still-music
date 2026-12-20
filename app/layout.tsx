import "./style.css";
export const metadata = {
  title: "STILL · Personal music",
  manifest: "/manifest.webmanifest",
  icons: {
    icon: "/192.png",
    apple: "/192.png",
  },
};
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
