import nspell from "nspell";
import affUrl from "../../../../node_modules/dictionary-en/index.aff?url";
import dicUrl from "../../../../node_modules/dictionary-en/index.dic?url";

export type SpellChecker = {
  correct(word: string): boolean;
  suggest(word: string): string[];
  addWord(word: string): void;
};

let checkerPromise: Promise<SpellChecker> | undefined;
const customDictionaryKey = "codemind-ide-custom-dictionary";

export function loadEnglishSpellChecker() {
  if (!checkerPromise) {
    checkerPromise = Promise.all([fetch(affUrl), fetch(dicUrl)]).then(async ([affResponse, dicResponse]) => {
      if (!affResponse.ok || !dicResponse.ok) throw new Error("The English spelling dictionary could not be loaded.");
      const [aff, dic] = await Promise.all([affResponse.text(), dicResponse.text()]);
      const dictionary = nspell({ aff, dic });
      let savedWords: unknown = [];
      try {
        savedWords = JSON.parse(localStorage.getItem(customDictionaryKey) ?? "[]");
      } catch {
        throw new Error("The custom spelling dictionary could not be read.");
      }
      if (!Array.isArray(savedWords) || savedWords.some((word) => typeof word !== "string")) {
        throw new Error("The custom spelling dictionary has an invalid format.");
      }
      for (const word of savedWords) dictionary.add(word);
      return {
        correct: dictionary.correct.bind(dictionary),
        suggest: dictionary.suggest.bind(dictionary),
        addWord(word: string) {
          const normalized = word.trim();
          if (!/^[A-Za-z][A-Za-z'-]{1,59}$/.test(normalized)) {
            throw new Error("Only words containing English letters, apostrophes, or hyphens can be added.");
          }
          const nextWords = new Set(savedWords as string[]);
          nextWords.add(normalized);
          if (nextWords.size > 2000) throw new Error("The custom spelling dictionary is full.");
          localStorage.setItem(customDictionaryKey, JSON.stringify([...nextWords]));
          dictionary.add(normalized);
          savedWords = [...nextWords];
        },
      };
    }).catch((cause: unknown) => {
      checkerPromise = undefined;
      throw cause;
    });
  }
  return checkerPromise;
}
