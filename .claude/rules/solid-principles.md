## SOLID Principles

Use SOLID as a guide, not a strict law. Follow it when it makes code easier
to read, test, or change. Skip it when it only adds layers.

Most code here is functions and modules (plus React components and hooks,
where there are any), not classes. Apply each idea at that level.

- **Single responsibility**: a function, module, component, or hook does one
  job and has one reason to change. Split it when it mixes concerns, for
  example fetching data, reshaping it, and rendering it in one place.
- **Open/closed**: add new behavior by adding code, not by editing code that
  already works. When new cases keep coming, prefer a lookup map or a
  passed-in function over a growing `if` or `switch` chain.
- **Liskov substitution**: code that implements a shared type must keep the
  whole contract. Do not throw for a case you "don't support", and do not
  return a different shape.
- **Interface segregation**: keep types and props small. A function or
  component asks only for the fields it uses, not a whole large object.
- **Dependency inversion**: pass dependencies in (a store, a client, a clock)
  instead of importing and calling them deep inside logic. This keeps core
  logic easy to test with fakes.

## Keep It Practical

- Do not add an interface, factory, or extra layer that has only one use.
  Wait until a second real use appears.
- A little repeated code is better than the wrong abstraction.
- If following SOLID would need a large refactor, make the small change the
  task needs and suggest the refactor to the user instead.
