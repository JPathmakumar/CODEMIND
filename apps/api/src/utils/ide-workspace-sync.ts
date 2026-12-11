const generatedDirectories = new Set([
  ".git",
  ".ssh",
  "node_modules",
  "dist",
  "build",
  "coverage",
  ".next",
  ".turbo",
  ".vite",
]);

export function isWorkspaceCredentialPath(value: string) {
  return value.split("/").some((part) => {
    const name = part.toLowerCase();
    return name === ".env" ||
      (/^\.env\./i.test(name) && !/^\.env\..*\.(?:example|sample|template|defaults?)$/i.test(name) && !/\.env\.(?:example|sample|template|defaults?)$/i.test(name)) ||
      [".npmrc", ".netrc", ".git-credentials", "credentials.json"].includes(name) ||
      /(?:^|[-_.])credentials?\.json$/i.test(name) ||
      /^(?:client[_-]?secret|service[_-]?account(?:[_-]?key)?|firebase-adminsdk(?:[-_].*)?|secrets?|token)\.json$/i.test(name) ||
      /^id_(?:rsa|ed25519|ecdsa|dsa)$/i.test(name) ||
      /\.(?:pem|key|p12|pfx)$/i.test(name);
  });
}

export function isWorkspaceGeneratedPath(value: string) {
  return value.split("/").some((part) => generatedDirectories.has(part.toLowerCase()));
}

export function isWorkspaceExcludedPath(value: string) {
  return isWorkspaceCredentialPath(value) || isWorkspaceGeneratedPath(value);
}

export function reconcileEmptyStandaloneWorkspace(files: unknown, previousDeletedPaths: readonly string[]) {
  const existingFiles = files && typeof files === "object" && !Array.isArray(files)
    ? files as Record<string, unknown>
    : {};
  const retainedFiles = Object.fromEntries(
    Object.entries(existingFiles).filter(([path, content]) =>
      isWorkspaceExcludedPath(path) && typeof content === "string",
    ),
  );
  const deletedPaths = new Set(previousDeletedPaths);
  for (const path of Object.keys(existingFiles)) {
    if (!isWorkspaceExcludedPath(path)) deletedPaths.add(path);
  }
  return { files: retainedFiles, deletedFiles: [...deletedPaths] };
}
