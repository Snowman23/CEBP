package ro.upb.cebp.worker.messaging;

/** Signals that an analytical result could not be published to Kafka. */
public class ResultPublicationException extends RuntimeException {

    public ResultPublicationException(String message, Throwable cause) {
        super(message, cause);
    }
}
