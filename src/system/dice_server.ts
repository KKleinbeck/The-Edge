import THE_EDGE from "./config-the-edge.js";

export default class DiceServer {
  static selectFromCritFailEvents(critFailEvents: ICritFailEvent[]): string {
    const table: string[] = [];
    for (const elem of critFailEvents) {
      for (let i = 0; i < elem.frequency; ++i) table.push(elem.name);
    }
    return table.random();
  }

  static async attributeCheck(config: IDiceServerConfig): Promise<IRollResult> {
    var dieResult = await this._attributeRoll();

    if (config.vantage == "Advantage") {
      const dieResults2 = await this._attributeRoll();
      if (dieResults2 < dieResult) dieResult = dieResults2;
    } else if (config.vantage == "Disadvantage") {
      const dieResults2 = await this._attributeRoll();
      if (dieResults2 > dieResult) dieResult = dieResults2;
    }

    return this.attributeOutcome(dieResult, config);
  }

  static async _attributeRoll(): Promise<number> {
    return await this.genericRoll("1d20");
  }

  static attributeOutcome(
    dieResult: number,
    config: IDiceServerConfig,
  ): IRollResult {
    const preResult: Partial<IRollResult> = {
      effectiveThreshold: config.threshold + config.modifier,
    };

    if (config.critDice.includes(dieResult)) {
      preResult.effectiveThreshold! += config.critBonus;
      preResult.outcome = "CritSuccess";
    } else if (config.critFailDice.includes(dieResult)) {
      preResult.effectiveThreshold! += config.critFailMalus;
      preResult.outcome = "CritFailure";
      preResult.critFailEvent = this.selectFromCritFailEvents(
        config.critFailEvents,
      );
    }

    const netOutcome = preResult.effectiveThreshold! - dieResult;
    return {
      outcome: netOutcome >= 0 ? "Success" : "Failure",
      quality: Math.floor(netOutcome / config.qualityStep),
      rolls: [dieResult],
      effectiveThreshold: preResult.effectiveThreshold!,
      ...preResult,
    };
  }

  static async proficiencyCheck(
    config: IDiceServerConfig,
  ): Promise<IRollResult> {
    var diceResults = await this._proficiencyRoll();

    if (config.vantage == "Advantage") {
      const diceResults2 = await this._proficiencyRoll();
      if (diceResults2.sum() < diceResults.sum()) diceResults = diceResults2;
    } else if (config.vantage == "Disadvantage") {
      const diceResults2 = await this._proficiencyRoll();
      if (diceResults2.sum() > diceResults.sum()) diceResults = diceResults2;
    }

    return this.proficiencyOutcome(diceResults, config);
  }

  static async _proficiencyRoll(): Promise<number[]> {
    const diceRes = await new Roll("4d20").evaluate();
    const diceResults = diceRes.dice[0].results.map(
      (x: foundryAny) => x.result,
    );
    return diceResults;
  }

  static proficiencyOutcome(
    diceResults: number[],
    config: IDiceServerConfig,
  ): IRollResult {
    let nCrits = 0,
      nCritFails = 0;
    for (const dieResult of diceResults) {
      if (config.critDice.includes(dieResult)) nCrits += 1;
      if (config.critFailDice.includes(dieResult)) nCritFails += 1;
    }

    const preResult: Partial<IRollResult> = {
      effectiveThreshold:
        config.threshold +
        config.modifier +
        nCrits * config.critDieBonus +
        nCritFails * config.critFailDieMalus,
    };
    if (nCrits - nCritFails >= 2) {
      preResult.effectiveThreshold! += config.critBonus;
      preResult.outcome = "CritSuccess";
    } else if (nCritFails - nCrits >= 2) {
      preResult.effectiveThreshold! += config.critFailMalus;
      preResult.critFailEvent = this.selectFromCritFailEvents(
        config.critFailEvents,
      );
      preResult.outcome = "CritFailure";
    }

    const netOutcome = preResult.effectiveThreshold! - diceResults.sum();
    return {
      outcome: netOutcome >= 0 ? "Success" : "Failure",
      quality: Math.floor(netOutcome / config.qualityStep),
      rolls: diceResults,
      total: diceResults.sum(),
      effectiveThreshold: preResult.effectiveThreshold!,
      ...preResult,
    };
  }

  static async attackCheck(
    config: IAttackRollPrompt,
  ): Promise<IAttackRollResult> {
    let [roll, netOutcome] = await this._attackRoll(config);

    if (config.vantage == "Advantage") {
      const [roll2, netOutcome2] = await this._attackRoll(config);
      if (netOutcome2 > netOutcome) roll = roll2;
    } else if (config.vantage == "Disadvantage") {
      const [roll2, netOutcome2] = await this._attackRoll(config);
      if (netOutcome2 < netOutcome) roll = roll2;
    }

    return DiceServer.attackOutcome(roll, config);
  }

  static async _attackRoll(
    prompt: IAttackRollPrompt,
  ): Promise<[IAttackRoll[], number]> {
    const rolls: IAttackRoll[] = [];
    let netOutcome: number = 0;
    for (let i = 0; i < prompt.nRolls; ++i) {
      const dieResult = await this.genericRoll("1d20");
      const attackResult = DiceServer.evaluateAttackDieResult(dieResult, prompt);
      rolls.push(attackResult);

      netOutcome += +attackResult.hit + 2 * +attackResult.crit;
    }
    return [rolls, netOutcome];
  }

  static evaluateAttackDieResult(dieResult: number, prompt: IAttackRollPrompt): IAttackRoll {
    const crit = prompt.critDice.includes(dieResult) && dieResult <= prompt.threshold;
    const hit = dieResult <= prompt.threshold && !prompt.critFailDice.includes(dieResult);
    return {crit, dieResult, hit};
  }

  static async attackOutcome(
    rolls: IAttackRoll[],
    prompt: IAttackRollPrompt,
  ): Promise<IAttackRollResult> {
    let damage: number[] = [];
    for (let i = 0; i < prompt.nRolls; ++i) {
      if (!rolls[i].hit) continue;

      damage.push(await DiceServer.genericRoll(prompt.damageRoll));
      if (rolls[i].crit) {
        damage[damage.length - 1] += DiceServer.max(prompt.damageRoll);
      }
    }

    let failEvent = "";
    const nCritFailures = rolls
      .map((x) => x.dieResult)
      .filter((x) => prompt.critFailDice.includes(x));
    if (nCritFailures.length >= 0.33335 * prompt.nRolls) {
      const failCheck = await DiceServer.genericRoll("1d20");
      if (
        prompt.critFailDice.includes(failCheck) ||
        failCheck > prompt.critFailCheckThreshold
      ) {
        failEvent = this.selectFromCritFailEvents(
          THE_EDGE.combatConfig.critFailTable,
        );
      }
    }

    return { damage, failEvent, prompt, rolls };
  }

  static async genericRoll(rollDescription: string): Promise<number> {
    const roll = await new Roll(rollDescription).evaluate();
    return roll._total;
  }

  static max(rollDescription: string) {
    const rolls: string[] = rollDescription.replace(/\s/g, "").split("+");
    let result: number = 0;

    for (const roll of rolls) {
      if (!isNaN(+roll)) {
        result += +roll; // Plain numbers are added
        continue;
      }

      const regex = /^(\d*)?d(\d+)([hl])?(\d*)?$/;
      const match = roll.match(regex);
      if (match) {
        let nDices: number = 1;
        if (match[4] === undefined && match[1] !== undefined) {
          nDices = +match[1];
        } else if (match[4] !== undefined) {
          nDices = +match[4];
        }
        let nSides: number = +match[2];
        result += nSides * nDices;
      }
    }
    return result;
  }
}
