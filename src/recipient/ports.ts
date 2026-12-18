export interface CashOutPort {
  /** Starts a SEP-24 withdrawal; returns the anchor's interactive URL to open in a new tab. */
  start(params: { secretKey: string; amount: string }): Promise<{ id: string; interactiveUrl: string }>;
  /** Polls the withdrawal. `payment` is present once the anchor says where to send the USDC. */
  status(id: string): Promise<{
    status: string;
    payment?: { destination: string; amount: string; memo?: string; memoType?: 'text' | 'id' | 'hash' };
    amountOut?: string;
    message?: string;
  }>;
}
