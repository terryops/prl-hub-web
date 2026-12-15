// The withdraw page's failure copy (iOS SafeTradeError.withdrawalMessage): a plain line for a dropped connection or
// an unreadable reply, and "<exchange> refused this request (HTTP n)" instead of a raw status and body.
import { gateFailureMessage } from "./gate.ts";
import { failureMessage, type TradeExchange, type TradeFailure, type Tr } from "./safetrade.ts";

export function withdrawalMessage(f: TradeFailure, tr: Tr, exchange: TradeExchange): string {
  if (f.kind === "unreached" || f.kind === "failed") return tr("网络连接失败，请检查网络后重试。");
  if (f.kind === "decode") return tr("无法读取交易所返回的信息，请稍后再试。");
  const message = exchange === "gate" ? gateFailureMessage(f, tr) : failureMessage(f, tr);
  if (f.kind !== "http" || !message.startsWith("HTTP ")) return message;
  return exchange === "gate" ? tr("Gate 拒绝了这个请求（{0}）", `HTTP ${f.status}`) : tr("SafeTrade 拒绝了这个请求（{0}）", `HTTP ${f.status}`);
}
