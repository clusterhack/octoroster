# Octoroster design

## Overview and goal

Octoroster is a web app intended to collect GitHub usernames and associate them with usernames from an LMS (learning management system). It will be launched using LTI. LMS user and course information are retrieved from the LTI launch parameters. Then, users should be able to also authenticate on GitHub via OAuth, so that their GitHub user information can also be retrieved. The associations between LMS and GitHub user information should be stored by the app, so it can later be used to construct a roster. 

The primary use case for these rosters is [Classroom50](https://github.com/foundation50/classroom50). The primary target LMS is Canvas (by Instructure) and, specifically, the [Rutgers instance](https://rutgers.instructure.com/).

## Tools and libraries

* Web application; only needs to support moden browsers (e.g., Chrome, Safari, Edge).
* Written in TypeScript.
* Use npm.
* Backend database should use MongoDB.
* **TODO** npm dependencies to be decided. This includes packages for LTI, GitHub OAuth, HTTP serving, and MongoDB (although implementing some of these features "from scratch", i.e., without introducing dependencies, should also be at least considered). Any reasonably well-maintained and trustworthy npm dependencies are acceptable. Strongly prefer dependencies with Typescript annotations!

## Deployment

* App will be deployed using Node on Ubuntu VM.
* App should listen to port 4000. An Nginx reverse proxy will redirect requests to the app.
* The public URL for the app will be `https://octoroster.do.clusterhack.net/`

## Overall user flow

### 1. Launch; record LMS user and course information

* The webapp should launch as an LTI tool.
* Upon launch, the course and user information should be displayed.
* If there are no database entries for the LMS course, or for the LMS user, those should be created.
* Furthermore, the fact that the user is associated with the particular course (and their role in it, e.g., instructor vs student) should also be recorded.
* Finally:
  * If GitHub information for the current LMS user exists, that should be displayed.
  * If such information is absent, then there should be a "Proceed to GitHub" button.

### 2. Record GitHub information

* Upon clicking on "Proceed to GitHub", the user should go through the GitHub OAuth authenication flow.
* Upon OAuth success, the GitHub user information should be recorded under the user's database record

### Additional features (TBD)

* Course instructors should be able to export a roster for that course, in CSV format. **TODO** Exact UI/flow TBD. Implemented after everything else works.

## Supported LTI features

* The LTI tool should be self-installable by instructors.
* **TODO** Details of supported tool registration flows are to be worked out.

## Stored information (backend)

**TODO** Exact mongo document schema(s) to be decided

* Users:
  * Primary key: LMS user id (string)
  * Unique key (if available): Canvas numerical user id
  * Additional information: everything user-related from LTI launch params (e.g., full name, email, etc)
  * GitHub user information: zero or one GitHub usernames may be associated with each user
* Courses:
  * Primary key: Canvas course id
  * Additional information: everything course-related from the LTI launch params (e.g., course name, etc)
* Rosters:
  * User-to-course relation (many-to-many)
  * Should also record the user's role on the LMS (e.g., student, instructor, etc)
