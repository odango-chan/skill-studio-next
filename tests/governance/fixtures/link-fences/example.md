# Fenced-link fixture

The next fence contains a placeholder link that must be ignored by the link
extractor (this fixture reproduces the T23 false positive):

```text
[Evidence](../evidence/example.md)
```

A tilde fence is also skipped:

~~~markdown
[Another placeholder](missing-target.md)
~~~

A real relative link outside fences must still be detected:
[real note](../notes/real.md)
