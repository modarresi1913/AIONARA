// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {IDIDRegistry} from "./interfaces/IDIDRegistry.sol";

/// @title ForecastCalibration
/// @notice Immutable pre-registration and source-attested binary forecast scoring.
/// @dev A trusted source DID is configured per decision class by the contract owner.
///      Outcomes are accepted only after the forecast resolution time and signed by that source.
contract ForecastCalibration is EIP712 {
    bytes32 public constant FORECAST_TYPEHASH = keccak256(
        "Forecast(bytes32 forecasterDid,bytes32 decisionClass,"
        "bytes32 questionHash,uint16 probabilityBps,uint64 resolveBy,uint256 nonce,uint64 deadline)"
    );
    bytes32 public constant OUTCOME_TYPEHASH = keccak256(
        "ForecastOutcome(bytes32 forecastId,uint8 outcome,"
        "bytes32 sourceRecordHash,uint256 nonce,uint64 deadline)"
    );
    uint64 public constant MAX_FORECAST_HORIZON = 365 days;
    uint64 public constant MAX_SIGNATURE_LIFETIME = 1 days;

    struct Forecast {
        bytes32 forecasterDid;
        bytes32 decisionClass;
        bytes32 questionHash;
        bytes32 sourceDid;
        bytes32 sourceRecordHash;
        uint16 probabilityBps;
        uint8 outcome;
        uint64 createdAt;
        uint64 resolveBy;
        uint64 resolvedAt;
        bool resolved;
    }

    struct Aggregate {
        uint64 count;
        uint256 brierSum;
        uint256 sumPredictedBps;
        uint256 sumObservedBps;
    }

    struct CalibrationBin {
        uint64 count;
        uint256 sumPredictedBps;
        uint256 sumObservedBps;
    }

    IDIDRegistry public immutable didRegistry;
    address public immutable owner;
    mapping(bytes32 decisionClass => bytes32 sourceDid) public outcomeSourceOf;
    mapping(bytes32 did => uint256 nonce) public forecastNonces;
    mapping(bytes32 did => uint256 nonce) public outcomeNonces;
    mapping(bytes32 forecastId => Forecast forecast) private _forecasts;
    mapping(bytes32 forecastId => bool exists) public forecastExists;
    mapping(
        bytes32 forecasterDid => mapping(
            bytes32 decisionClass => mapping(bytes32 questionHash => bool)
        )
    ) public questionAlreadyForecasted;
    mapping(bytes32 forecasterDid => mapping(bytes32 decisionClass => Aggregate score))
        private _scores;
    mapping(
        bytes32 forecasterDid => mapping(
            bytes32 decisionClass => mapping(uint8 bin => CalibrationBin)
        )
    ) private _bins;

    error InvalidDependency();
    error UnauthorizedOwner();
    error InvalidDecisionClass();
    error InvalidSource();
    error InvalidDID();
    error UnauthorizedAgent();
    error SameForecasterAndSource();
    error InvalidForecast();
    error InvalidProbability();
    error InvalidResolveTime();
    error InvalidDeadline();
    error InvalidSignature();
    error ForecastAlreadyExists();
    error DuplicateQuestion();
    error UnknownForecast();
    error AlreadyResolved();
    error ForecastNotMature();
    error InvalidOutcome();
    error InvalidSourceRecord();

    event OutcomeSourceConfigured(bytes32 indexed decisionClass, bytes32 indexed sourceDid);
    event ForecastRegistered(
        bytes32 indexed forecastId,
        bytes32 indexed forecasterDid,
        bytes32 indexed decisionClass,
        bytes32 questionHash,
        uint16 probabilityBps,
        uint64 resolveBy,
        bytes32 sourceDid
    );
    event ForecastResolved(
        bytes32 indexed forecastId,
        bytes32 indexed forecasterDid,
        bytes32 indexed decisionClass,
        uint8 outcome,
        bytes32 sourceDid,
        bytes32 sourceRecordHash,
        uint256 brierError
    );

    constructor(address didRegistry_) EIP712("AIONARA Forecast Calibration", "1") {
        if (didRegistry_ == address(0)) revert InvalidDependency();
        didRegistry = IDIDRegistry(didRegistry_);
        owner = msg.sender;
    }

    function setOutcomeSource(bytes32 decisionClass, bytes32 sourceDid) external {
        if (msg.sender != owner) revert UnauthorizedOwner();
        if (decisionClass == bytes32(0)) revert InvalidDecisionClass();
        if (sourceDid == bytes32(0) || didRegistry.agentOf(sourceDid) == address(0)) {
            revert InvalidSource();
        }
        outcomeSourceOf[decisionClass] = sourceDid;
        emit OutcomeSourceConfigured(decisionClass, sourceDid);
    }

    function forecastDigest(
        bytes32 forecasterDid,
        bytes32 decisionClass,
        bytes32 questionHash,
        uint16 probabilityBps,
        uint64 resolveBy,
        uint256 nonce,
        uint64 deadline
    ) public view returns (bytes32) {
        bytes32 structHash = keccak256(
            abi.encode(
                FORECAST_TYPEHASH,
                forecasterDid,
                decisionClass,
                questionHash,
                probabilityBps,
                resolveBy,
                nonce,
                deadline
            )
        );
        return _hashTypedDataV4(structHash);
    }

    function outcomeDigest(
        bytes32 forecastId,
        uint8 outcome,
        bytes32 sourceRecordHash,
        uint256 nonce,
        uint64 deadline
    ) public view returns (bytes32) {
        bytes32 structHash = keccak256(
            abi.encode(OUTCOME_TYPEHASH, forecastId, outcome, sourceRecordHash, nonce, deadline)
        );
        return _hashTypedDataV4(structHash);
    }

    /// @notice The registered forecaster signs a forecast before its resolution deadline.
    function registerForecast(
        bytes32 forecasterDid,
        bytes32 decisionClass,
        bytes32 questionHash,
        uint16 probabilityBps,
        uint64 resolveBy,
        uint64 deadline,
        bytes calldata signature
    ) external returns (bytes32 forecastId) {
        if (forecasterDid == bytes32(0) || didRegistry.agentOf(forecasterDid) == address(0)) {
            revert InvalidDID();
        }
        address forecaster = didRegistry.agentOf(forecasterDid);
        if (msg.sender != forecaster) revert UnauthorizedAgent();
        if (decisionClass == bytes32(0) || questionHash == bytes32(0)) revert InvalidForecast();
        if (probabilityBps > 10_000) revert InvalidProbability();

        bytes32 sourceDid = outcomeSourceOf[decisionClass];
        if (sourceDid == bytes32(0) || didRegistry.agentOf(sourceDid) == address(0)) {
            revert InvalidSource();
        }
        if (sourceDid == forecasterDid) revert SameForecasterAndSource();
        if (questionAlreadyForecasted[forecasterDid][decisionClass][questionHash]) {
            revert DuplicateQuestion();
        }
        if (resolveBy <= block.timestamp || resolveBy > block.timestamp + MAX_FORECAST_HORIZON) {
            revert InvalidResolveTime();
        }
        if (deadline < block.timestamp || deadline > block.timestamp + MAX_SIGNATURE_LIFETIME) {
            revert InvalidDeadline();
        }

        uint256 nonce = forecastNonces[forecasterDid];
        bytes32 digest = forecastDigest(
            forecasterDid, decisionClass, questionHash, probabilityBps, resolveBy, nonce, deadline
        );
        if (ECDSA.recover(digest, signature) != forecaster) revert InvalidSignature();
        forecastId = keccak256(abi.encode(digest, address(this), block.chainid));
        if (forecastExists[forecastId]) revert ForecastAlreadyExists();

        forecastNonces[forecasterDid] = nonce + 1;
        forecastExists[forecastId] = true;
        questionAlreadyForecasted[forecasterDid][decisionClass][questionHash] = true;
        _forecasts[forecastId] = Forecast({
            forecasterDid: forecasterDid,
            decisionClass: decisionClass,
            questionHash: questionHash,
            sourceDid: sourceDid,
            sourceRecordHash: bytes32(0),
            probabilityBps: probabilityBps,
            outcome: 0,
            createdAt: uint64(block.timestamp),
            resolveBy: resolveBy,
            resolvedAt: 0,
            resolved: false
        });

        emit ForecastRegistered(
            forecastId,
            forecasterDid,
            decisionClass,
            questionHash,
            probabilityBps,
            resolveBy,
            sourceDid
        );
    }

    /// @notice The pre-authorized source signs the binary outcome after resolveBy.
    function resolveForecast(
        bytes32 forecastId,
        uint8 outcome,
        bytes32 sourceRecordHash,
        uint64 deadline,
        bytes calldata signature
    ) external {
        if (!forecastExists[forecastId]) revert UnknownForecast();
        Forecast storage forecast = _forecasts[forecastId];
        if (forecast.resolved) revert AlreadyResolved();
        if (block.timestamp < forecast.resolveBy) revert ForecastNotMature();
        if (outcome > 1) revert InvalidOutcome();
        if (sourceRecordHash == bytes32(0)) revert InvalidSourceRecord();
        if (deadline < block.timestamp || deadline > block.timestamp + MAX_SIGNATURE_LIFETIME) {
            revert InvalidDeadline();
        }

        address source = didRegistry.agentOf(forecast.sourceDid);
        if (source == address(0)) revert InvalidSource();
        if (msg.sender != source) revert UnauthorizedAgent();

        uint256 nonce = outcomeNonces[forecast.sourceDid];
        bytes32 digest = outcomeDigest(forecastId, outcome, sourceRecordHash, nonce, deadline);
        if (ECDSA.recover(digest, signature) != source) revert InvalidSignature();
        outcomeNonces[forecast.sourceDid] = nonce + 1;

        forecast.outcome = outcome;
        forecast.sourceRecordHash = sourceRecordHash;
        forecast.resolvedAt = uint64(block.timestamp);
        forecast.resolved = true;

        uint256 observedBps = outcome == 1 ? 10_000 : 0;
        uint256 difference = forecast.probabilityBps > observedBps
            ? forecast.probabilityBps - observedBps
            : observedBps - forecast.probabilityBps;
        uint256 brierError = difference * difference;

        Aggregate storage aggregate = _scores[forecast.forecasterDid][forecast.decisionClass];
        aggregate.count += 1;
        aggregate.brierSum += brierError;
        aggregate.sumPredictedBps += forecast.probabilityBps;
        aggregate.sumObservedBps += observedBps;

        uint8 bin = forecast.probabilityBps == 10_000 ? 9 : uint8(forecast.probabilityBps / 1_000);
        CalibrationBin storage calibrationBin =
            _bins[forecast.forecasterDid][forecast.decisionClass][bin];
        calibrationBin.count += 1;
        calibrationBin.sumPredictedBps += forecast.probabilityBps;
        calibrationBin.sumObservedBps += observedBps;

        emit ForecastResolved(
            forecastId,
            forecast.forecasterDid,
            forecast.decisionClass,
            outcome,
            forecast.sourceDid,
            sourceRecordHash,
            brierError
        );
    }

    function forecastOf(bytes32 forecastId) external view returns (Forecast memory) {
        if (!forecastExists[forecastId]) revert UnknownForecast();
        return _forecasts[forecastId];
    }

    function scoreOf(bytes32 forecasterDid, bytes32 decisionClass)
        external
        view
        returns (Aggregate memory)
    {
        return _scores[forecasterDid][decisionClass];
    }

    function calibrationBinOf(bytes32 forecasterDid, bytes32 decisionClass, uint8 bin)
        external
        view
        returns (CalibrationBin memory)
    {
        if (bin > 9) revert InvalidForecast();
        return _bins[forecasterDid][decisionClass][bin];
    }
}
