import { create } from "zustand";

interface WorkspaceSelection {
  workspaceId: string | null;
  filePath: string | null;
  conversationId: string | null;
  selectWorkspace: (workspaceId: string | null) => void;
  selectFile: (filePath: string | null) => void;
  selectConversation: (conversationId: string | null) => void;
}

export const useWorkspaceSelection = create<WorkspaceSelection>((set) => ({
  workspaceId: null,
  filePath: null,
  conversationId: null,
  selectWorkspace: (workspaceId) => set({ workspaceId, filePath: null }),
  selectFile: (filePath) => set({ filePath }),
  selectConversation: (conversationId) => set({ conversationId }),
}));
