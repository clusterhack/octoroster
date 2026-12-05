import { describe, expect, it } from "vitest";
import { exportNames, titleCase } from "../../src/roster/names.js";

type Names = Parameters<typeof exportNames>[0];

const user = (
  name: string | null,
  givenName: string | null = null,
  familyName: string | null = null,
): Names => ({ name, givenName, familyName });

describe("exportNames: source", () => {
  it("uses the given and family names when both are set", () => {
    expect(exportNames(user("Ignored Full", "Mary", "Smith"))).toEqual({
      first: "Mary",
      last: "Smith",
    });
  });

  it("splits the full name when the family name is null", () => {
    expect(exportNames(user("Mary Ann Smith", "Mary", null))).toEqual({
      first: "Mary Ann",
      last: "Smith",
    });
  });

  it("splits the full name when the given name is null", () => {
    expect(exportNames(user("Mary Ann Smith", null, "Smith"))).toEqual({
      first: "Mary Ann",
      last: "Smith",
    });
  });

  it("splits the full name when both are null", () => {
    expect(exportNames(user("Mary Smith"))).toEqual({
      first: "Mary",
      last: "Smith",
    });
  });

  it("keeps the given name alone when there is no full name to split", () => {
    expect(exportNames(user(null, "mary", null))).toEqual({
      first: "Mary",
      last: "",
    });
  });

  it("keeps the family name alone when there is no full name to split", () => {
    expect(exportNames(user(null, null, "SMITH"))).toEqual({
      first: "",
      last: "Smith",
    });
  });

  it("is blank when all three are null", () => {
    expect(exportNames(user(null))).toEqual({ first: "", last: "" });
  });
});

describe("exportNames: splitting users.name", () => {
  it.each<[string, string, string]>([
    ["Mary Smith", "Mary", "Smith"],
    ["Mary Ann Smith", "Mary Ann", "Smith"],
    ["Smith, Mary Ann", "Mary Ann", "Smith"],
    ["Smith ,  Mary", "Mary", "Smith"],
    ["Smith, Jr., John", "Jr., John", "Smith"],
    ["Smith,", "", "Smith"],
    [", Mary", "Mary", ""],
    ["Cher", "Cher", ""],
    ["  Mary \t  Ann \n Smith  ", "Mary Ann", "Smith"],
    // Accepted: a multi-word family name without a comma splits wrongly.
    ["Juan de la Cruz", "Juan De La", "Cruz"],
  ])("%j → %j / %j", (name, first, last) => {
    expect(exportNames(user(name))).toEqual({ first, last });
  });

  it("is blank for a name that is empty after trimming", () => {
    expect(exportNames(user("   "))).toEqual({ first: "", last: "" });
  });

  it("title-cases the split parts", () => {
    expect(exportNames(user("MARY ANN O'BRIEN"))).toEqual({
      first: "Mary Ann",
      last: "O'Brien",
    });
  });
});

describe("titleCase", () => {
  it.each<[string, string]>([
    ["mary", "Mary"],
    ["MARY", "Mary"],
    ["Mary", "Mary"],
    ["o'brien", "O'Brien"],
    ["O’BRIEN", "O’Brien"],
    ["SMITH-JONES", "Smith-Jones"],
    ["smith-jones", "Smith-Jones"],
    ["McDonald", "McDonald"],
    ["DeShawn", "DeShawn"],
    ["MacKenzie", "MacKenzie"],
    ["ÉLODIE", "Élodie"],
    ["élodie", "Élodie"],
    ["van der berg", "Van Der Berg"],
    ["mary ann", "Mary Ann"],
    ["MARY mcdonald McDonald", "Mary Mcdonald McDonald"],
    ["j.", "J."],
    ["", ""],
  ])("%j → %j", (input, output) => {
    expect(titleCase(input)).toBe(output);
  });

  it("keeps the separators exactly as they are", () => {
    expect(titleCase("anne-marie  o'neil")).toBe("Anne-Marie  O'Neil");
  });

  it("is locale-independent (dotted and dotless i)", () => {
    expect(titleCase("istanbul")).toBe("Istanbul");
    expect(titleCase("ISTANBUL")).toBe("Istanbul");
  });

  it("uppercases a first letter outside the Basic Multilingual Plane", () => {
    // U+10428 DESERET SMALL LETTER LONG I → U+10400 capital.
    expect(titleCase("\u{10428}\u{10428}")).toBe("\u{10400}\u{10428}");
  });
});
