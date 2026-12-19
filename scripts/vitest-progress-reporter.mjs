export default class VitestProgressReporter {
  totalFiles = 0
  completedFiles = 0
  passedTests = 0
  failedTests = 0
  skippedTests = 0

  onTestRunStart(specifications) {
    this.totalFiles = specifications.length
    this.completedFiles = 0
    this.passedTests = 0
    this.failedTests = 0
    this.skippedTests = 0
    console.log(`[test progress] Starting ${this.totalFiles} test files.`)
  }

  onTestModuleEnd(testModule) {
    this.completedFiles += 1
    let filePassed = 0
    let fileFailed = 0
    let fileSkipped = 0

    for (const testCase of testModule.children.allTests()) {
      const state = testCase.result().state
      if (state === 'passed') filePassed += 1
      else if (state === 'failed') fileFailed += 1
      else fileSkipped += 1
    }

    this.passedTests += filePassed
    this.failedTests += fileFailed
    this.skippedTests += fileSkipped

    const duration = Math.round(testModule.diagnostic().duration ?? 0)
    console.log(
      `[test progress] ${this.completedFiles}/${this.totalFiles} files; `
      + `${this.passedTests} passed, ${this.failedTests} failed, ${this.skippedTests} skipped; `
      + `${testModule.relativeModuleId} (${duration} ms)`,
    )
  }

  onTestRunEnd(_testModules, _unhandledErrors, reason) {
    console.log(
      `[test progress] Finished ${this.completedFiles}/${this.totalFiles} files `
      + `(${this.passedTests} passed, ${this.failedTests} failed, ${this.skippedTests} skipped; ${reason}).`,
    )
  }
}
