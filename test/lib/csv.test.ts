import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { toCsv, type CsvCell } from "../../src/lib/csv.js";

function hasPython(): boolean {
  try {
    execFileSync("python3", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

/** Parses CSV text with Python's standard csv module; returns the rows. */
function parseWithPython(text: string): string[][] {
  const script = [
    "import csv, io, json, sys",
    'data = sys.stdin.buffer.read().decode("utf-8")',
    'rows = list(csv.reader(io.StringIO(data, newline="")))',
    "sys.stdout.write(json.dumps(rows))",
  ].join("\n");
  const out = execFileSync("python3", ["-I", "-c", script], {
    input: Buffer.from(text, "utf8"),
  });
  return JSON.parse(out.toString("utf8")) as string[][];
}

describe("toCsv", () => {
  it("writes a header-only file as one CRLF-terminated line", () => {
    expect(toCsv(["a", "b"], [])).toBe("a,b\r\n");
  });

  it("ends every line, including the last, with CRLF", () => {
    expect(
      toCsv(
        ["a", "b"],
        [
          ["1", "2"],
          ["3", "4"],
        ],
      ),
    ).toBe("a,b\r\n1,2\r\n3,4\r\n");
  });

  it("writes null as an empty cell and numbers as plain digits", () => {
    expect(toCsv(["a", "b", "c"], [[null, 583231, ""]])).toBe(
      "a,b,c\r\n,583231,\r\n",
    );
  });

  it.each([
    ["a,b", '"a,b"'],
    ['say "hi"', '"say ""hi"""'],
    ["line\nbreak", '"line\nbreak"'],
    ["carriage\rreturn", '"carriage\rreturn"'],
    ["plain text", "plain text"],
  ])("quotes %j as %j", (field, written) => {
    expect(toCsv(["h"], [[field]])).toBe(`h\r\n${written}\r\n`);
  });

  it.each(["=", "+", "-", "@", "\t", "\r"])(
    "neutralizes a field starting with %j",
    (start) => {
      const line = toCsv(["h"], [[`${start}x`]]).split("\r\n")[1] ?? "";
      // Starts with the quote mark, with or without RFC 4180 quoting.
      expect(line.replace(/^"/, "").startsWith(`'${start}x`)).toBe(true);
    },
  );

  it("neutralizes before quoting", () => {
    expect(toCsv(["h"], [["=1,2"]])).toBe('h\r\n"\'=1,2"\r\n');
  });

  it("leaves fields with those characters elsewhere alone", () => {
    expect(toCsv(["h"], [["Smith-Jones"], ["a@b.edu"]])).toBe(
      "h\r\nSmith-Jones\r\na@b.edu\r\n",
    );
  });

  it("never changes numbers, even negative ones", () => {
    expect(toCsv(["h"], [[-5]])).toBe("h\r\n-5\r\n");
  });

  it("passes non-ASCII text through and adds no byte-order mark", () => {
    const text = toCsv(["first_name"], [["Élodie"], ["Søren"], ["李"]]);
    expect(text).toBe("first_name\r\nÉlodie\r\nSøren\r\n李\r\n");
    expect(text.charCodeAt(0)).not.toBe(0xfeff);
  });

  it("applies the same rules to the header", () => {
    expect(toCsv(["a,b", "=c"], [])).toBe('"a,b",\'=c\r\n');
  });

  it("refuses a row whose length differs from the header's", () => {
    expect(() => toCsv(["a", "b"], [["1"]])).toThrow(/row 1 has 1 cells/);
  });

  it.each([NaN, Infinity])("refuses the number %s", (n) => {
    expect(() => toCsv(["a"], [[n]])).toThrow(/not a finite number/);
  });
});

describe.skipIf(!hasPython())(
  "toCsv output read by Python's csv module",
  () => {
    it("round-trips tricky fields", () => {
      const header = ["netid", "github_id", "first_name", "email"];
      const rows: CsvCell[][] = [
        ["abc123", 583231, 'Mary "M" Ann, Jr.', "m@example.edu"],
        ["def456", 4242, "two\r\nlines", null],
        ["ghi789", 1, "Élodie Søren 李", ""],
      ];
      expect(parseWithPython(toCsv(header, rows))).toEqual([
        header,
        ["abc123", "583231", 'Mary "M" Ann, Jr.', "m@example.edu"],
        ["def456", "4242", "two\r\nlines", ""],
        ["ghi789", "1", "Élodie Søren 李", ""],
      ]);
    });

    it("round-trips neutralized fields with their leading quote mark", () => {
      expect(parseWithPython(toCsv(["h"], [["=SUM(A1)"], ["@x,y"]]))).toEqual([
        ["h"],
        ["'=SUM(A1)"],
        ["'@x,y"],
      ]);
    });
  },
);
