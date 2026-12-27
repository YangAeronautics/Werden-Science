for (const name of ["werden-forum-live-design", "werden-forum-preview"]) {
  try {
    const task = await useTaskSpace(name);
    await task.finish({ keep: [] });
    console.log("finished", name);
  } catch (e) {
    console.log("skip", name, String(e));
  }
}
