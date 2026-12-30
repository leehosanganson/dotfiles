# Feature work

**Trigger:** Implementing a feature or user-facing behavior.

A feature goes through five parts. Each part ends with something the next part needs, so no part starts from a guess.

| Part          | Question it answers                     | Skill              | Ends with                                                  | Lifecycle stage |
| ------------- | --------------------------------------- | ------------------ | ---------------------------------------------------------- | --------------- |
| 1. Value      | Is it worth building, and in what form? | `/product-design`  | User stories, picked mock-up, and feature brief            | Plan            |
| 2. Experience | What will people do and see?            | `/frontend-design` | User journeys, agreed screens, what the server must supply | Design          |
| 3. Contract   | What do both sides promise each other?  | `/architect`       | API, data shape, ownership, migration, errors              | Design          |
| 4. Build      | How do we make it real?                 | `/stage-build`     | Working frontend and backend                               | Build           |
| 5. Proof      | Can people really do it?                | `/stage-test`      | The journeys pass on the real system                       | Test            |

**Size first.** Say in one line which parts apply, and why a part is skipped or already done.

- **Full:** new behavior that people see. All five parts.
- **Agreed form:** the user has already decided what and how. Record that as part 1 and start at part 2.
- **No screen:** an API, a command, or data work. Do part 1 only when the value or form is not settled. Replace part 2 with scenarios from the view of the caller or operator.
- **Small:** one obvious form inside existing screens and interfaces. Write one picture and one check in the plan first, change or add its journey, build, and prove.

At each lifecycle stage, load and follow its stage skill (`/stage-plan`, `/stage-design`, `/stage-build`, `/stage-test`, `/stage-deploy`), only when that stage starts. The main agent owns the lifecycle and records work as native todos in the format `(Task Name) - Stage (Plan/Implement/Test/...): (Description)`. Preserve the requested stopping point and approval boundaries.

1. **Start.** Invoke `/feature-worktree` unless the user explicitly requests the current checkout, the task is already in its isolated worktree, or worktrees are unsuitable. Keep the branch local; pushing belongs to an authorized PR workflow. Invoke `/project-context` unless conventions, branch, and PR state are already known. Clarify expected behavior, constraints, and approval boundaries.
2. **Value.** Invoke `/product-design`. Gate: the user picked the form, or has clearly delegated the choice. "Do not build it" ends the work here. The feature brief becomes the goal, scope, and acceptance criteria of the Plan record. When the project tracks work in issues, the issue holds the user stories, how it feels to use, and the picked mock-up (pictures, a film when something moves, and the design file, from `/design-mockup`) before part 2 starts; if one is missing there, add it first.
3. **Experience.** Start from the picked mock-up; do not draw it again. Follow `/frontend-design` up to its step 6: the journeys, the screens, the rules, and what the server must supply. Stop before its build steps, which belong to part 4 of the table. Gate: the user agreed to the pictures, unless delegated. Every promise in the brief is covered by a journey, and every journey belongs to a promise.
4. **Contract.** Invoke `/architect` and `/principle-foundational-thinking` with the list from part 2. Write down requests, answers, errors, and data in the project's usual place, with an example answer for each screen. When the build spans several files or has an open decision, finish the Plan record now with `/plan`: ordered tasks for both sides. Skip `/architect` when nothing changes in an interface, data shape, or ownership, and say so. When the contract cannot serve a screen, go back to part 2 openly.
5. **Build.** Put the journeys into the project's test format first and see them fail for the right reason. Then build the frontend and the backend at the same time, in separate checkouts, through `/delegate`: design-heavy screens (`/frontend-design` from step 7) go to the contributor that is best at design, against the example answers; API, server, database, and data work goes to another, tested with `/tdd` and `/principle-test-behavior` at the contract. Add integration coverage, or state the gap when the repository has no way to run it. Keep the work together when one side is trivial. Invoke `/principle-read-before-writing`, `/principle-simplicity-first`, and `/principle-surgical-changes`. A change of the contract goes through the main agent and to both sides.
6. **Join.** The main agent brings both sides together and removes example data from what ships. Look for gaps between both sides before the review in part 5 of the table.
7. **Proof.** Run the journeys against the real server, database, and interface, without mocked answers for the feature's own parts. Look at pictures of each step. Then compare the result with the brief: does it do the job from part 1? The journeys stay in the project's end-to-end tests, so that each requirement is checked again after every later change. Invoke `/principle-prove-it-works`, and `/code-review` once on the changed files unless the change has no logic. Get the independent `evaluator` review when Autopilot requires it. A journey that fails, or can run only against mocks, means that the feature is not done; report it as such.
8. **Keep.** The journeys stay in the repository as tests. Update the documentation. Note what the user should watch to know whether the feature helps.

**Changing a journey during the build** changes what was agreed. Fix a wrong word or a missing step freely; ask the user when the change takes away or alters something that people were promised. Never weaken a journey to make it pass.

**Boundary:** Preserve explicit user approval constraints. Do not turn a small feature into an adjacent refactor. When nobody is there to decide a gate and the choice was not delegated, prepare the decision with a recommendation and go on with other independent work. Keep dependent parts in order; only the two sides of part 4 run at the same time. Contributors do not own a part or stage and do not need to delegate. For explicit Autopilot implementation, use `/stage-deploy` for scoped publication and PR follow-through without requesting redundant authorization. Ordinary bounded Autopilot stops at verified review readiness; a feature within a sustained run follows the parent playbook's delivery policy and merge gate. Deployment remains separately gated. Worktree removal uses `Playbook: worktree-cleanup`.
