import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  isCourseStaff,
  isStudent,
  shortRoleNames,
} from "../../src/lti/roles.js";

// Course roles as Canvas sends them in the LTI 1.1 `roles` parameter.
const LEARNER = "Learner";
const INSTRUCTOR = "Instructor";
const TA = "urn:lti:role:ims/lis/TeachingAssistant";
const DESIGNER = "urn:lti:role:ims/lis/ContentDeveloper";
const OBSERVER = "urn:lti:role:ims/lis/Learner/NonCreditLearner";

describe("shortRoleNames", () => {
  it("takes the last segment of each URN and keeps short names", () => {
    expect(
      shortRoleNames([
        "urn:lti:role:ims/lis/TeachingAssistant",
        "Learner",
        "urn:lti:role:ims/lis/Learner/NonCreditLearner",
        "http://purl.imsglobal.org/vocab/lis/v2/membership#Instructor",
      ]),
    ).toEqual([
      "TeachingAssistant",
      "Learner",
      "NonCreditLearner",
      "Instructor",
    ]);
  });

  it("drops duplicates, keeping first-seen order", () => {
    expect(
      shortRoleNames(["Learner", "urn:lti:role:ims/lis/Learner", "Instructor"]),
    ).toEqual(["Learner", "Instructor"]);
  });

  it("returns nothing for no roles", () => {
    expect(shortRoleNames([])).toEqual([]);
  });
});

describe("isCourseStaff / isStudent", () => {
  it.each<[string, string[], boolean, boolean]>([
    ["student", [LEARNER], false, true],
    ["student (full URN)", ["urn:lti:role:ims/lis/Learner"], false, true],
    ["instructor", [INSTRUCTOR], true, false],
    ["instructor (full URN)", ["urn:lti:role:ims/lis/Instructor"], true, false],
    ["TA", [TA], true, false],
    ["TA (short name)", ["TeachingAssistant"], true, false],
    ["instructor who is also a learner", [INSTRUCTOR, LEARNER], true, false],
    ["TA who is also a learner", [LEARNER, TA], true, false],
    ["designer", [DESIGNER], false, false],
    ["designer who is also a learner", [DESIGNER, LEARNER], false, false],
    ["observer", [OBSERVER], false, false],
    ["no roles", [], false, false],
    ["unknown role", ["Mentor"], false, false],
    [
      "repeated learner",
      [LEARNER, "urn:lti:role:ims/lis/Learner"],
      false,
      true,
    ],
  ])("%s: staff %s, student %s", (_name, roles, staff, student) => {
    expect(isCourseStaff(roles)).toBe(staff);
    expect(isStudent(roles)).toBe(student);
  });

  it("matches whole role names, not substrings", () => {
    expect(isCourseStaff(["NotAnInstructor"])).toBe(false);
    expect(isStudent(["NonCreditLearner"])).toBe(false);
    expect(isStudent(["urn:lti:role:ims/lis/Learner/Learner"])).toBe(true);
  });

  it("reads the recorded instructor launch as staff", () => {
    const fixture = JSON.parse(
      readFileSync("test/fixtures/canvas-launch-instructor.json", "utf8"),
    ) as { params: { roles: string } };
    const roles = fixture.params.roles.split(",");
    expect(isCourseStaff(roles)).toBe(true);
    expect(isStudent(roles)).toBe(false);
  });
});
