// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {MGPFixture} from "./MGPFixture.sol";
import {ForecastCalibration} from "../../contracts/ForecastCalibration.sol";

contract ForecastCalibrationTest is MGPFixture {
    bytes32 internal constant DECISION_CLASS = keccak256("release-readiness");
    bytes32 internal constant QUESTION_HASH =
        keccak256("Will the declared release criterion be met?");
    ForecastCalibration internal calibration;

    function setUp() public override {
        super.setUp();
        _registerAgent(AGENT_A_DID, agentA, AGENT_A_PK);
        _registerAgent(AGENT_B_DID, agentB, AGENT_B_PK);
        calibration = new ForecastCalibration(address(didReg));
        calibration.setOutcomeSource(DECISION_CLASS, AGENT_B_DID);
    }

    function _registerForecast(uint16 probabilityBps)
        internal
        returns (bytes32 forecastId, uint64 resolveBy)
    {
        return _registerForecast(probabilityBps, QUESTION_HASH);
    }

    function _registerForecast(uint16 probabilityBps, bytes32 questionHash)
        internal
        returns (bytes32 forecastId, uint64 resolveBy)
    {
        resolveBy = uint64(block.timestamp + 2 days);
        uint64 deadline = uint64(block.timestamp + calibration.MAX_SIGNATURE_LIFETIME() - 1);
        uint256 nonce = calibration.forecastNonces(AGENT_A_DID);
        bytes32 digest = calibration.forecastDigest(
            AGENT_A_DID, DECISION_CLASS, questionHash, probabilityBps, resolveBy, nonce, deadline
        );
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(AGENT_A_PK, digest);
        vm.prank(agentA);
        forecastId = calibration.registerForecast(
            AGENT_A_DID,
            DECISION_CLASS,
            questionHash,
            probabilityBps,
            resolveBy,
            deadline,
            abi.encodePacked(r, s, v)
        );
    }

    function _resolve(bytes32 forecastId, uint64 resolveBy, uint8 outcome)
        internal
        returns (bytes32 sourceRecordHash)
    {
        vm.warp(resolveBy);
        sourceRecordHash = keccak256(abi.encode("source-record", forecastId, outcome));
        uint64 deadline = uint64(block.timestamp + calibration.MAX_SIGNATURE_LIFETIME() - 1);
        uint256 nonce = calibration.outcomeNonces(AGENT_B_DID);
        bytes32 digest =
            calibration.outcomeDigest(forecastId, outcome, sourceRecordHash, nonce, deadline);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(AGENT_B_PK, digest);
        vm.prank(agentB);
        calibration.resolveForecast(
            forecastId, outcome, sourceRecordHash, deadline, abi.encodePacked(r, s, v)
        );
    }

    function test_ForecastIsCommittedBeforeDeadlineAndSourceAttestsOutcome() public {
        (bytes32 forecastId, uint64 resolveBy) = _registerForecast(7_500);
        ForecastCalibration.Forecast memory beforeResolution = calibration.forecastOf(forecastId);
        assertEq(beforeResolution.forecasterDid, AGENT_A_DID);
        assertEq(beforeResolution.sourceDid, AGENT_B_DID);
        assertEq(beforeResolution.probabilityBps, 7_500);
        assertFalse(beforeResolution.resolved);
        assertLt(beforeResolution.createdAt, beforeResolution.resolveBy);

        bytes32 sourceRecordHash = _resolve(forecastId, resolveBy, 1);
        ForecastCalibration.Forecast memory resolved = calibration.forecastOf(forecastId);
        assertTrue(resolved.resolved);
        assertEq(resolved.outcome, 1);
        assertEq(resolved.sourceRecordHash, sourceRecordHash);

        ForecastCalibration.Aggregate memory score =
            calibration.scoreOf(AGENT_A_DID, DECISION_CLASS);
        assertEq(score.count, 1);
        assertEq(score.brierSum, 6_250_000);
        assertEq(score.sumPredictedBps, 7_500);
        assertEq(score.sumObservedBps, 10_000);

        ForecastCalibration.CalibrationBin memory bin =
            calibration.calibrationBinOf(AGENT_A_DID, DECISION_CLASS, 7);
        assertEq(bin.count, 1);
        assertEq(bin.sumPredictedBps, 7_500);
        assertEq(bin.sumObservedBps, 10_000);
    }

    function test_BrierScoreAndCalibrationBinsAggregateByDecisionClass() public {
        // Pre-register both forecasts at the same timestamp before resolving either.
        (bytes32 yesId, uint64 yesResolveBy) = _registerForecast(7_500);
        (bytes32 noId, uint64 noResolveBy) =
            _registerForecast(2_500, keccak256("different proposition"));

        _resolve(yesId, yesResolveBy, 1);
        _resolve(noId, noResolveBy, 0);

        ForecastCalibration.Aggregate memory score =
            calibration.scoreOf(AGENT_A_DID, DECISION_CLASS);
        assertEq(score.count, 2);
        assertEq(score.brierSum, 12_500_000);
        assertEq(score.sumPredictedBps, 10_000);
        assertEq(score.sumObservedBps, 10_000);

        assertEq(calibration.calibrationBinOf(AGENT_A_DID, DECISION_CLASS, 7).count, 1);
        assertEq(calibration.calibrationBinOf(AGENT_A_DID, DECISION_CLASS, 2).count, 1);
    }

    function test_ForecastCannotBeResolvedBeforeResolveBy() public {
        (bytes32 forecastId,) = _registerForecast(5_000);
        vm.prank(agentB);
        vm.expectRevert(ForecastCalibration.ForecastNotMature.selector);
        calibration.resolveForecast(
            forecastId, 1, keccak256("source"), uint64(block.timestamp + calibration.MAX_SIGNATURE_LIFETIME() - 1), hex""
        );
    }

    function test_OnlyConfiguredSourceCanResolve() public {
        _registerAgent(bytes32(uint256(0xCAFE_BABE_004)), attackerAddr, ATTACKER_PK);
        (bytes32 forecastId, uint64 resolveBy) = _registerForecast(5_000);
        vm.warp(resolveBy);
        vm.prank(attackerAddr);
        vm.expectRevert(ForecastCalibration.UnauthorizedAgent.selector);
        calibration.resolveForecast(
            forecastId, 1, keccak256("source"), uint64(block.timestamp + 1 hours), hex""
        );
    }

    function test_ForecasterCannotBeItsOwnOutcomeSource() public {
        calibration.setOutcomeSource(DECISION_CLASS, AGENT_A_DID);
        uint64 resolveBy = uint64(block.timestamp + 2 days);
        uint64 deadline = uint64(block.timestamp + calibration.MAX_SIGNATURE_LIFETIME() - 1);
        uint256 nonce = calibration.forecastNonces(AGENT_A_DID);
        bytes32 digest = calibration.forecastDigest(
            AGENT_A_DID, DECISION_CLASS, QUESTION_HASH, 5_000, resolveBy, nonce, deadline
        );
        (uint8 v, bytes32 r, bytes32 sigS) = vm.sign(AGENT_A_PK, digest);
        vm.prank(agentA);
        vm.expectRevert(ForecastCalibration.SameForecasterAndSource.selector);
        calibration.registerForecast(
            AGENT_A_DID,
            DECISION_CLASS,
            QUESTION_HASH,
            5_000,
            resolveBy,
            deadline,
            abi.encodePacked(r, sigS, v)
        );
    }

    function test_OnlyOwnerCanConfigureOutcomeSource() public {
        vm.prank(agentA);
        vm.expectRevert(ForecastCalibration.UnauthorizedOwner.selector);
        calibration.setOutcomeSource(DECISION_CLASS, AGENT_A_DID);
    }

    function test_ForecastRequiresRegisteredAgentSignature() public {
        uint64 resolveBy = uint64(block.timestamp + 2 days);
        uint64 deadline = uint64(block.timestamp + calibration.MAX_SIGNATURE_LIFETIME() - 1);
        bytes32 digest = calibration.forecastDigest(
            AGENT_A_DID, DECISION_CLASS, QUESTION_HASH, 5_000, resolveBy, 0, deadline
        );
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(AGENT_B_PK, digest);
        vm.prank(agentA);
        vm.expectRevert(ForecastCalibration.InvalidSignature.selector);
        calibration.registerForecast(
            AGENT_A_DID,
            DECISION_CLASS,
            QUESTION_HASH,
            5_000,
            resolveBy,
            deadline,
            abi.encodePacked(r, s, v)
        );
    }

    function test_OutcomeRequiresConfiguredSourceSignature() public {
        (bytes32 forecastId, uint64 resolveBy) = _registerForecast(5_000);
        vm.warp(resolveBy);
        uint64 deadline = uint64(block.timestamp + calibration.MAX_SIGNATURE_LIFETIME() - 1);
        bytes32 sourceRecordHash = keccak256("source-record");
        bytes32 digest = calibration.outcomeDigest(forecastId, 1, sourceRecordHash, 0, deadline);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(AGENT_A_PK, digest);
        vm.prank(agentB);
        vm.expectRevert(ForecastCalibration.InvalidSignature.selector);
        calibration.resolveForecast(
            forecastId, 1, sourceRecordHash, deadline, abi.encodePacked(r, s, v)
        );
    }

    function test_ForecastCannotBeResolvedTwice() public {
        (bytes32 forecastId, uint64 resolveBy) = _registerForecast(5_000);
        _resolve(forecastId, resolveBy, 1);
        vm.prank(agentB);
        vm.expectRevert(ForecastCalibration.AlreadyResolved.selector);
        calibration.resolveForecast(
            forecastId, 1, keccak256("again"), uint64(block.timestamp + 1 hours), hex""
        );
    }

    function test_OutcomeMustBeBinaryAndSourceRecordMustBeNonzero() public {
        (bytes32 forecastId, uint64 resolveBy) = _registerForecast(5_000);
        vm.warp(resolveBy);
        vm.prank(agentB);
        vm.expectRevert(ForecastCalibration.InvalidOutcome.selector);
        calibration.resolveForecast(
            forecastId, 2, keccak256("source"), uint64(block.timestamp + 1 hours), hex""
        );

        vm.prank(agentB);
        vm.expectRevert(ForecastCalibration.InvalidSourceRecord.selector);
        calibration.resolveForecast(
            forecastId, 1, bytes32(0), uint64(block.timestamp + 1 hours), hex""
        );
    }

    function test_SameQuestionCannotBeRegisteredTwiceByOneForecaster() public {
        _registerForecast(5_000);
        uint64 resolveBy = uint64(block.timestamp + 2 days);
        uint64 deadline = uint64(block.timestamp + calibration.MAX_SIGNATURE_LIFETIME() - 1);
        uint256 nonce = calibration.forecastNonces(AGENT_A_DID);
        bytes32 digest = calibration.forecastDigest(
            AGENT_A_DID, DECISION_CLASS, QUESTION_HASH, 6_000, resolveBy, nonce, deadline
        );
        (uint8 v, bytes32 r, bytes32 sigS) = vm.sign(AGENT_A_PK, digest);
        vm.prank(agentA);
        vm.expectRevert(ForecastCalibration.DuplicateQuestion.selector);
        calibration.registerForecast(
            AGENT_A_DID,
            DECISION_CLASS,
            QUESTION_HASH,
            6_000,
            resolveBy,
            deadline,
            abi.encodePacked(r, sigS, v)
        );
    }

    function test_ForecastRequiresAnAuthorizedSource() public {
        bytes32 otherClass = keccak256("unconfigured-class");
        uint64 resolveBy = uint64(block.timestamp + 2 days);
        uint64 deadline = uint64(block.timestamp + calibration.MAX_SIGNATURE_LIFETIME() - 1);
        bytes32 digest = calibration.forecastDigest(
            AGENT_A_DID, otherClass, QUESTION_HASH, 5_000, resolveBy, 0, deadline
        );
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(AGENT_A_PK, digest);
        vm.prank(agentA);
        vm.expectRevert(ForecastCalibration.InvalidSource.selector);
        calibration.registerForecast(
            AGENT_A_DID,
            otherClass,
            QUESTION_HASH,
            5_000,
            resolveBy,
            deadline,
            abi.encodePacked(r, s, v)
        );
    }
}
