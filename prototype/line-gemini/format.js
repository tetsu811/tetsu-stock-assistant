// 不用 toLocaleString：它第一次執行約要 7 ms CPU，會吃掉 Cloudflare 免費版每次 10 ms 的大半。
export function num(n) {
  const [whole, decimals] = String(Math.abs(Number(n.toFixed(4)))).split(".");
  return (n < 0 ? "-" : "") + whole.replace(/\B(?=(\d{3})+$)/g, ",") + (decimals ? `.${decimals}` : "");
}
export const signed = (n) => (n > 0 ? "+" : "") + num(n);
