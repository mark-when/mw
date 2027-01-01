import {
  isViewProtocolMessage,
  VIEW_PROTOCOL_VERSION,
  type DocumentState,
  type InteractionState,
  type RpcEvent,
  type RpcResponse,
  type ViewThemePayload,
} from "@markwhen/view-client";

export interface WatchSessionCallbacks {
  getTheme: () => ViewThemePayload;
  getDocument: () => DocumentState;
  getInteraction?: () => InteractionState;
  onInteractionChange?: (interaction: InteractionState) => void;
}

export interface WatchSocketLike {
  send: (data: string) => void;
  readyState: number;
}

const WS_OPEN = 1;

export function createDocumentPushEvent(
  document: DocumentState
): RpcEvent<"document", DocumentState> {
  return {
    protocolVersion: VIEW_PROTOCOL_VERSION,
    kind: "event",
    type: "document",
    params: document,
  };
}

export function createThemePushEvent(
  theme: ViewThemePayload
): RpcEvent<"theme", ViewThemePayload> {
  return {
    protocolVersion: VIEW_PROTOCOL_VERSION,
    kind: "event",
    type: "theme",
    params: theme,
  };
}

export function handleWatchClientMessage(
  ws: WatchSocketLike,
  rawData: string,
  callbacks: WatchSessionCallbacks,
  interactionState: InteractionState
): InteractionState {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawData);
  } catch {
    return interactionState;
  }

  if (!isViewProtocolMessage(parsed)) {
    return interactionState;
  }

  if (parsed.kind === "event") {
    if (parsed.type === "setHoveringPath") {
      const next: InteractionState = {
        ...interactionState,
        hoveringPath: parsed.params as InteractionState["hoveringPath"],
      };
      callbacks.onInteractionChange?.(next);
      return next;
    }
    if (parsed.type === "setDetailPath") {
      const next: InteractionState = {
        ...interactionState,
        detailPath: parsed.params as InteractionState["detailPath"],
      };
      callbacks.onInteractionChange?.(next);
      return next;
    }
    return interactionState;
  }

  if (parsed.kind === "request") {
    let response: RpcResponse;
    if (parsed.type === "getTheme") {
      response = {
        protocolVersion: VIEW_PROTOCOL_VERSION,
        ...(parsed.sessionId ? { sessionId: parsed.sessionId } : {}),
        id: parsed.id,
        kind: "response",
        type: parsed.type,
        result: callbacks.getTheme(),
      };
    } else if (parsed.type === "getDocument") {
      response = {
        protocolVersion: VIEW_PROTOCOL_VERSION,
        ...(parsed.sessionId ? { sessionId: parsed.sessionId } : {}),
        id: parsed.id,
        kind: "response",
        type: parsed.type,
        result: callbacks.getDocument(),
      };
    } else if (parsed.type === "getInteraction") {
      response = {
        protocolVersion: VIEW_PROTOCOL_VERSION,
        ...(parsed.sessionId ? { sessionId: parsed.sessionId } : {}),
        id: parsed.id,
        kind: "response",
        type: parsed.type,
        result: callbacks.getInteraction?.() ?? interactionState,
      };
    } else {
      response = {
        protocolVersion: VIEW_PROTOCOL_VERSION,
        ...(parsed.sessionId ? { sessionId: parsed.sessionId } : {}),
        id: parsed.id,
        kind: "response",
        type: parsed.type,
        error: {
          code: "method_not_found",
          message: `mw watch server does not handle request "${parsed.type}".`,
        },
      };
    }

    if (ws.readyState === WS_OPEN) {
      ws.send(JSON.stringify(response));
    }
  }

  return interactionState;
}
