export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs" && process.env.AP_MOCK === "1") {
    const { server } = await import("./mocks/server");
    server.listen({ onUnhandledRequest: "warn" });
    // Realtime stand-in (SRS §5.4) until T-COMM serves /v1/ws; build with NEXT_PUBLIC_WS_URL=ws://localhost:4010/v1/ws.
    const { startMockWsServer } = await import("./mocks/ws-server");
    await startMockWsServer({ port: Number(process.env.AP_MOCK_WS_PORT ?? 4010) }).catch((e: unknown) =>
      console.warn("[mock] WebSocket server not started:", e),
    );
  }
}
