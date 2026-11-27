(define (domain light_domain)
        (:requirements :strips)
        (:predicates (on ?l) (off ?l))
        (:action switch_on
                :parameters (?l)
                :precondition (and (off ?l))
                :effect (and (on ?l) (not (off ?l)))
        )
        (:action switch_off
                :parameters (?l)
                :precondition   (and (off ?l))
                :effect (and (off ?l) (not (on ?l)))
        )
)